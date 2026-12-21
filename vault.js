// Never Forget vault format v2.
//
// A random 256-bit Vault Key (VK) protects everything. VK is stored only inside "key slots",
// each of which wraps VK with its own key-encryption key (KEK):
//   - password slot : KEK = Argon2id(master password, random salt), 64 MiB / 3 passes
//   - passkey slots : KEK = HKDF(WebAuthn PRF output of that passkey)
//   - recovery slot : KEK = HKDF(160-bit random recovery key)
// The payload is encrypted twice with independent keys derived from VK via HKDF:
//   inner layer AES-256-GCM (WebCrypto), outer layer XChaCha20-Poly1305 (@noble/ciphers).
// Breaking one cipher alone reveals nothing.

import { xchacha20poly1305, argon2id } from './vendor/crypto-libs.js';
import { b64, randomBytes as rnd } from './crypto.js';

export const FORMAT = 'neverforget-v2';
export const ARGON = { m: 65536, t: 3, p: 1 }; // KiB, iterations, lanes
const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64url = {
  to: (u8) => b64.to(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  from: (s) => b64.from(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)),
};

function concat(a, b) { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }

export async function hkdf(ikm, info, len = 32) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('never-forget-hkdf-salt-v2'), info: enc.encode(info) }, k, len * 8));
}
const gcmKey = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

function slotAad(slot) {
  const p = slot.params || {};
  const parts = Object.keys(p).sort().map((k) => `${k}=${p[k]}`).join('&');
  return enc.encode(`${FORMAT}|slot|${slot.id}|${slot.type}|${parts}`);
}

async function wrapInto(slot, kek, vk) {
  const iv = rnd(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: slotAad(slot) }, await gcmKey(kek), vk);
  kek.fill(0);
  return { ...slot, iv: b64.to(iv), wrapped: b64.to(new Uint8Array(ct)), updatedAt: Date.now() };
}

async function unwrapFrom(slot, kek) {
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64.from(slot.iv), additionalData: slotAad(slot) }, await gcmKey(kek), b64.from(slot.wrapped));
    return new Uint8Array(pt);
  } catch {
    throw new Error('WRONG_KEY');
  } finally { kek.fill(0); }
}

// ---------- payload: two independent layers ----------

export async function seal(vk, data) {
  const inner = await hkdf(vk, 'nf-inner-aes256gcm');
  const outer = await hkdf(vk, 'nf-outer-xchacha20poly1305');
  const ad = enc.encode(`${FORMAT}|payload`);
  const iv = rnd(12);
  const ct1 = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ad }, await gcmKey(inner), enc.encode(JSON.stringify(data))));
  const nonce = rnd(24);
  const ct2 = xchacha20poly1305(outer, nonce, ad).encrypt(concat(iv, ct1));
  inner.fill(0); outer.fill(0);
  return { alg: 'aes-256-gcm+xchacha20-poly1305', nonce: b64.to(nonce), ct: b64.to(ct2) };
}

export async function open(vk, payload) {
  const inner = await hkdf(vk, 'nf-inner-aes256gcm');
  const outer = await hkdf(vk, 'nf-outer-xchacha20poly1305');
  const ad = enc.encode(`${FORMAT}|payload`);
  try {
    const layer1 = xchacha20poly1305(outer, b64.from(payload.nonce), ad).decrypt(b64.from(payload.ct));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: layer1.slice(0, 12), additionalData: ad }, await gcmKey(inner), layer1.slice(12));
    return JSON.parse(dec.decode(pt));
  } catch {
    throw new Error('WRONG_KEY');
  } finally { inner.fill(0); outer.fill(0); }
}

// ---------- key slots ----------

function checkArgon(p) {
  // Bounds also stop a doctored file from demanding so much memory that unlocking crashes a phone.
  if (p.kdf !== 'argon2id' || !(p.m >= 19456 && p.m <= 262144) || !(p.t >= 1 && p.t <= 10) || !(p.p >= 1 && p.p <= 4)) {
    throw new Error('Unsafe key derivation parameters');
  }
}

export async function passwordKek(password, p) {
  checkArgon(p);
  return argon2id({
    password: password.normalize('NFKC'), salt: b64.from(p.salt), parallelism: p.p, iterations: p.t,
    memorySize: p.m, hashLength: 32, outputType: 'binary',
  });
}

export async function makePasswordSlot(vk, password, argon = ARGON) {
  const slot = { id: 'password', type: 'password', params: { kdf: 'argon2id', ...argon, salt: b64.to(rnd(16)) } };
  return wrapInto(slot, await passwordKek(password, slot.params), vk);
}

// Recovery key: 160 random bits shown as 8 groups of 4 base32 characters.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newRecoveryCode() {
  const bytes = rnd(20);
  let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  return out.match(/.{4}/g).join('-');
}
function recoveryBytes(code) {
  const s = code.toUpperCase().replace(/[^A-Z2-7]/g, '');
  if (s.length !== 32) throw new Error('WRONG_KEY');
  let bits = 0, val = 0; const out = [];
  for (const ch of s) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
export async function makeRecoverySlot(vk, code) {
  return wrapInto({ id: 'recovery', type: 'recovery', params: { kdf: 'hkdf' } }, await hkdf(recoveryBytes(code), 'nf-recovery-kek'), vk);
}

// rpId: the web address the passkey belongs to (passkeys only work there). Bound into the slot like every parameter.
export async function makePasskeySlot(vk, { credId, prfSalt, label, prf, rpId }) {
  const slot = { id: `pk-${credId.slice(0, 22)}`, type: 'passkey', params: { credId, prfSalt, label, created: Date.now(), ...(rpId ? { rpId } : {}) } };
  return wrapInto(slot, await hkdf(prf, 'nf-passkey-kek'), vk);
}

// Two-factor slot: needs BOTH the master password and a specific passkey.
// KEK = HKDF(Argon2id(password) || PRF(passkey)); neither factor alone can unwrap the vault key.
export async function makeTwoFactorSlot(vk, password, { credId, prfSalt, label, prf, rpId }, argon = ARGON) {
  const params = { kdf: 'argon2id', ...argon, salt: b64.to(rnd(16)), credId, prfSalt, label, created: Date.now(), ...(rpId ? { rpId } : {}) };
  const slot = { id: `tf-${credId.slice(0, 22)}`, type: 'twofactor', params };
  const pk = await passwordKek(password, params);
  const kek = await hkdf(concat(pk, prf), 'nf-2fa-kek');
  pk.fill(0);
  return wrapInto(slot, kek, vk);
}

// ---------- vault file ----------

export async function createVault(password, data) {
  const vk = rnd(32);
  const recoveryCode = newRecoveryCode();
  const slots = [await makePasswordSlot(vk, password), await makeRecoverySlot(vk, recoveryCode)];
  const file = { format: FORMAT, vaultId: b64url.to(rnd(16)), slots, payload: await seal(vk, data), updatedAt: Date.now() };
  return { file, vk, recoveryCode };
}

export function isVaultFile(f) {
  return !!f && f.format === FORMAT && typeof f.vaultId === 'string' && Array.isArray(f.slots) && f.payload?.ct;
}

const activeSlots = (file, type) => file.slots.filter((s) => !s.removed && (!type || s.type === type));
export const passkeySlots = (file) => activeSlots(file, 'passkey');
export const twoFactorSlots = (file) => activeSlots(file, 'twofactor');
export const hasPasswordSlot = (file) => activeSlots(file, 'password').length > 0;
// Two-factor mode: no single-factor (password-only or passkey-only) way in, apart from the offline recovery key.
// Passkeys made before the move to vault.ngangom.org.uk carry no rpId: they belong to the old GitHub address.
export const LEGACY_RP = 'ngangom01.github.io';
export const slotRp = (s) => s.params.rpId || LEGACY_RP;
export const requiresTwoFactor = (file) => !hasPasswordSlot(file) && !passkeySlots(file).length && twoFactorSlots(file).length > 0;

async function finish(file, vk) {
  const data = await open(vk, file.payload);
  return { vk, data };
}

export async function unlockWithPassword(file, password) {
  const slot = activeSlots(file, 'password')[0];
  if (!slot) throw new Error('WRONG_KEY');
  return finish(file, await unwrapFrom(slot, await passwordKek(password, slot.params)));
}

export async function unlockWithRecovery(file, code) {
  const slot = activeSlots(file, 'recovery')[0];
  if (!slot) throw new Error('WRONG_KEY');
  return finish(file, await unwrapFrom(slot, await hkdf(recoveryBytes(code), 'nf-recovery-kek')));
}

export async function unlockWithPasskey(file, credId, prf) {
  const slot = passkeySlots(file).find((s) => s.params.credId === credId);
  if (!slot) throw new Error('UNKNOWN_PASSKEY');
  return finish(file, await unwrapFrom(slot, await hkdf(prf, 'nf-passkey-kek')));
}

export async function unlockWithTwoFactor(file, password, credId, prf) {
  const slot = twoFactorSlots(file).find((s) => s.params.credId === credId);
  if (!slot) throw new Error('UNKNOWN_PASSKEY');
  const pk = await passwordKek(password, slot.params);
  const kek = await hkdf(concat(pk, prf), 'nf-2fa-kek');
  pk.fill(0);
  return finish(file, await unwrapFrom(slot, kek));
}

export function upsertSlot(file, slot) {
  const slots = file.slots.filter((s) => s.id !== slot.id);
  slots.push(slot);
  return { ...file, slots };
}

export function removeSlot(file, id) {
  return upsertSlot(file, { id, removed: true, updatedAt: Date.now() });
}

// Last-writer-wins per slot id, so a password change or new passkey on one device reaches the others.
export function mergeSlots(a, b) {
  const m = new Map(a.map((s) => [s.id, s]));
  for (const s of b) { const cur = m.get(s.id); if (!cur || (s.updatedAt || 0) > (cur.updatedAt || 0)) m.set(s.id, s); }
  return [...m.values()];
}
