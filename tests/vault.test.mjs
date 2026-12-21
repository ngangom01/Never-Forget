import assert from 'node:assert/strict';
import * as V from '../vault.js';
import { b64 } from '../crypto.js';

const data = { entries: [{ id: 'a', name: 'Bank', password: 'pässwörd' }], settings: {} };
const t0 = Date.now();
const { file, vk, recoveryCode } = await V.createVault('Lantern-Quiet-Harbor-27', data);
console.log('create (argon2id 64MiB):', Date.now() - t0, 'ms');
assert.match(recoveryCode, /^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/);
assert.ok(!JSON.stringify(file).includes('Bank'));

// password, recovery
assert.deepEqual((await V.unlockWithPassword(file, 'Lantern-Quiet-Harbor-27')).data, data);
await assert.rejects(V.unlockWithPassword(file, 'wrong'), /WRONG_KEY/);
assert.deepEqual((await V.unlockWithRecovery(file, recoveryCode.toLowerCase().replace(/-/g, ' '))).data, data);
await assert.rejects(V.unlockWithRecovery(file, 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA'), /WRONG_KEY/);

// passkey slot with a simulated PRF output
const prf = crypto.getRandomValues(new Uint8Array(32));
let f2 = V.upsertSlot(file, await V.makePasskeySlot(vk, { credId: 'cred_ABC-123_xyzxyzxyzxyzxyz', prfSalt: b64.to(new Uint8Array(32)), label: 'iPhone', prf: prf.slice() }));
assert.deepEqual((await V.unlockWithPasskey(f2, 'cred_ABC-123_xyzxyzxyzxyzxyz', prf.slice())).data, data);
await assert.rejects(V.unlockWithPasskey(f2, 'cred_ABC-123_xyzxyzxyzxyzxyz', new Uint8Array(32)), /WRONG_KEY/);
assert.equal(V.passkeySlots(f2).length, 1);

// tampered slot params (e.g. swapped label/credId) fail authentication
const tam = structuredClone(f2); tam.slots.find((s) => s.type === 'passkey').params.label = 'evil';
await assert.rejects(V.unlockWithPasskey(tam, 'cred_ABC-123_xyzxyzxyzxyzxyz', prf.slice()), /WRONG_KEY/);

// argon params downgrade rejected
const weak = structuredClone(file); weak.slots[0].params.m = 1024;
await assert.rejects(V.unlockWithPassword(weak, 'x'), /Unsafe/);
const huge = structuredClone(file); huge.slots[0].params.m = 1048576; // 1 GiB: refused before any work
await assert.rejects(V.unlockWithPassword(huge, 'x'), /Unsafe/);

// both layers: tamper outer ciphertext
const t = structuredClone(file); const ct = b64.from(t.payload.ct); ct[40] ^= 1; t.payload.ct = b64.to(ct);
await assert.rejects(V.unlockWithPassword(t, 'Lantern-Quiet-Harbor-27'), /WRONG_KEY/);

// change password keeps the same VK; remove passkey; merge slots LWW
const f3 = V.upsertSlot(f2, await V.makePasswordSlot(vk, 'New-Tide-Copper-Falcon-9'));
await assert.rejects(V.unlockWithPassword(f3, 'Lantern-Quiet-Harbor-27'));
assert.deepEqual((await V.unlockWithPassword(f3, 'New-Tide-Copper-Falcon-9')).data, data);
await new Promise((r) => setTimeout(r, 5));
const f4 = V.removeSlot(f3, V.passkeySlots(f3)[0].id);
assert.equal(V.passkeySlots(f4).length, 0);
const merged = V.mergeSlots(f2.slots, f4.slots);
assert.equal(merged.find((s) => s.id === 'password').params.salt, f3.slots.find((s) => s.id === 'password').params.salt);
assert.equal(V.passkeySlots({ slots: merged }).length, 0);

// fresh nonces each seal
const s1 = await V.seal(vk, data), s2 = await V.seal(vk, data);
assert.notEqual(s1.nonce, s2.nonce);
assert.ok(V.isVaultFile(file));
// two-factor slot: needs password AND passkey
const prf2 = crypto.getRandomValues(new Uint8Array(32));
let tf = V.upsertSlot(f2, await V.makeTwoFactorSlot(vk, 'Lantern-Quiet-Harbor-27', { credId: 'tfcred_ZZZZZZZZZZZZZZZZZZZZZZ', prfSalt: b64.to(new Uint8Array(32)), label: 'Pixel', prf: prf2.slice() }));
tf = V.removeSlot(V.removeSlot(tf, 'password'), V.passkeySlots(tf)[0].id);
assert.ok(V.requiresTwoFactor(tf));
await assert.rejects(V.unlockWithPassword(tf, 'Lantern-Quiet-Harbor-27'));
await assert.rejects(V.unlockWithPasskey(tf, 'cred_ABC-123_xyzxyzxyzxyzxyz', prf.slice()));
await assert.rejects(V.unlockWithTwoFactor(tf, 'wrong-password', 'tfcred_ZZZZZZZZZZZZZZZZZZZZZZ', prf2.slice()), /WRONG_KEY/);
await assert.rejects(V.unlockWithTwoFactor(tf, 'Lantern-Quiet-Harbor-27', 'tfcred_ZZZZZZZZZZZZZZZZZZZZZZ', new Uint8Array(32)), /WRONG_KEY/);
assert.deepEqual((await V.unlockWithTwoFactor(tf, 'Lantern-Quiet-Harbor-27', 'tfcred_ZZZZZZZZZZZZZZZZZZZZZZ', prf2.slice())).data, data);
assert.deepEqual((await V.unlockWithRecovery(tf, recoveryCode)).data, data);
// passkeys remember their address; older ones count as the GitHub address, and the address can't be edited
const prf3 = crypto.getRandomValues(new Uint8Array(32));
const newPk = await V.makePasskeySlot(vk, { credId: 'cred_NEWHOST_xyzxyzxyzxyzxyz', prfSalt: b64.to(new Uint8Array(32)), label: 'iPhone', prf: prf3.slice(), rpId: 'vault.ngangom.org.uk' });
assert.equal(V.slotRp(newPk), 'vault.ngangom.org.uk');
assert.equal(V.slotRp(f2.slots.find((s) => s.type === 'passkey')), 'ngangom01.github.io');
const fRp = V.upsertSlot(file, newPk);
assert.deepEqual((await V.unlockWithPasskey(fRp, 'cred_NEWHOST_xyzxyzxyzxyzxyz', prf3.slice())).data, data);
const tampered = structuredClone(fRp); tampered.slots.find((s) => s.id === newPk.id).params.rpId = 'evil.example';
await assert.rejects(V.unlockWithPasskey(tampered, 'cred_NEWHOST_xyzxyzxyzxyzxyz', prf3.slice()));
console.log('All vault v2 tests passed');
