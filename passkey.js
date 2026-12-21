// Passkey unlock via the WebAuthn PRF extension.
// The passkey (synced by Apple Passwords or Google Password Manager) produces a secret that only it
// can produce, after Face ID / fingerprint / device PIN. That secret unwraps the vault key.
import { randomBytes as rnd, b64 } from './crypto.js';
import { b64url } from './vault.js';

const APP = 'Never Forget';
const DEVICE_KEY = 'nf.pk.device'; // which passkey this device uses (its credential id; not secret)

// Known passkey providers by AAGUID (the authenticator model id reported when a passkey is created).
const PROVIDERS = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'Apple Passwords',
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'Apple Passwords',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome on Mac',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
};

export function passkeysAvailable() {
  return !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
}

export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Pixel/.test(ua)) return 'Pixel';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'PC';
  return 'device';
}

// The passkey this device used last (so unlocking asks for just that one: one tap, no chooser).
export const devicePasskey = () => localStorage.getItem(DEVICE_KEY);
export const rememberDevicePasskey = (credId) => localStorage.setItem(DEVICE_KEY, credId);
export const forgetDevicePasskey = () => localStorage.removeItem(DEVICE_KEY);

function providerFrom(cred) {
  try {
    const ad = new Uint8Array(cred.response.getAuthenticatorData());
    if (ad.length < 53 || !(ad[32] & 0x40)) return '';
    const hex = Array.from(ad.slice(37, 53), (b) => b.toString(16).padStart(2, '0')).join('');
    const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    return PROVIDERS[id] || '';
  } catch { return ''; }
}

// existingCredIds: passkeys already in the vault, so the same password app can't get a second one.
export async function registerPasskey({ purpose = '', existingCredIds = [] } = {}) {
  const prfSalt = rnd(32);
  const device = deviceName();
  const name = `${APP}${purpose ? ` ${purpose}` : ''} · ${device}`; // what the system passkey sheet shows
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { id: location.hostname, name: APP },
      user: { id: rnd(16), name, displayName: name },
      challenge: rnd(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
      excludeCredentials: existingCredIds.map((id) => ({ type: 'public-key', id: b64url.from(id) })),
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
  rememberDevicePasskey(credId);
  const provider = providerFrom(cred);
  return { credId, prfSalt: b64.to(prfSalt), prf: new Uint8Array(prf), rpId: location.hostname, label: provider ? `${device} · ${provider}` : `Added on ${device}` };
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
  const credId = b64url.to(new Uint8Array(assertion.rawId));
  const userHandle = assertion.response.userHandle ? new Uint8Array(assertion.response.userHandle) : null;
  return { credId, prf: new Uint8Array(prf), userHandle };
}

// Passkeys made by older versions were named "Never Forget (Apple Passwords, added on iPhone)".
// Where the browser supports the WebAuthn Signal API, the name in the password app is updated to the
// short style. Unsupported browsers simply keep the old name.
// Done only once per passkey: iOS shows a "Passkey Updated" notice every time a name is sent.
const TIDIED = 'nf.pk.tidied';
export function tidyPasskeyName(userHandle, slotLabel = '', credId = '') {
  try {
    if (!userHandle || typeof PublicKeyCredential.signalCurrentUserDetails !== 'function') return;
    const done = JSON.parse(localStorage.getItem(TIDIED) || '[]');
    if (credId && done.includes(credId)) return;
    if (credId) localStorage.setItem(TIDIED, JSON.stringify([...done, credId]));
    const device = (slotLabel.match(/added on (\w+)/i) || [])[1] || deviceName();
    const purpose = /2FA/.test(slotLabel) ? ' 2FA' : '';
    const name = `${APP}${purpose} · ${device}`;
    PublicKeyCredential.signalCurrentUserDetails({ rpId: location.hostname, userId: b64url.to(userHandle), name, displayName: name })
      .catch(() => {});
  } catch { /* optional */ }
}
