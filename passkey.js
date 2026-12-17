// Passkey unlock via the WebAuthn PRF extension.
// The passkey (synced by iCloud Keychain or Google Password Manager) produces a secret that only it
// can produce, after Face ID / fingerprint / device PIN. That secret unwraps the vault key.
import { randomBytes as rnd, b64 } from './crypto.js';
import { b64url } from './vault.js';

export function passkeysAvailable() {
  return !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
}

export async function registerPasskey(label) {
  const prfSalt = rnd(32);
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { id: location.hostname, name: 'Never Forget' },
      user: { id: rnd(16), name: label, displayName: label },
      challenge: rnd(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
      extensions: { prf: { eval: { first: prfSalt } } },
    },
  });
  const ext = cred.getClientExtensionResults();
  if (ext.prf && ext.prf.enabled === false) throw new Error('PRF_UNSUPPORTED');
  const credId = b64url.to(new Uint8Array(cred.rawId));
  let prf = ext.prf?.results?.first;
  if (!prf) {
    // Some platforms only return PRF output on sign-in, not on creation.
    prf = (await evaluatePasskeys([{ params: { credId, prfSalt: b64.to(prfSalt) } }])).prf;
  }
  return { credId, prfSalt: b64.to(prfSalt), prf: new Uint8Array(prf) };
}

export async function evaluatePasskeys(slots) {
  const evalByCredential = {};
  for (const s of slots) evalByCredential[s.params.credId] = { first: b64.from(s.params.prfSalt) };
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: rnd(32),
      rpId: location.hostname,
      allowCredentials: slots.map((s) => ({ type: 'public-key', id: b64url.from(s.params.credId) })),
      userVerification: 'required',
      extensions: { prf: { evalByCredential } },
    },
  });
  const prf = assertion.getClientExtensionResults().prf?.results?.first;
  if (!prf) throw new Error('PRF_UNSUPPORTED');
  return { credId: b64url.to(new Uint8Array(assertion.rawId)), prf: new Uint8Array(prf) };
}

export function defaultPasskeyLabel() {
  const ua = navigator.userAgent;
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad|Macintosh.*Mobile/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : 'device';
  const keychain = /iPhone|iPad|Macintosh/.test(ua) && !/CriOS|Chrome/.test(ua) ? 'Apple Passwords' : 'Google Password Manager';
  return `Never Forget (${keychain}, added on ${device})`;
}
