// Public configuration. Nothing here is secret.
// GOOGLE_CLIENT_ID: the OAuth "Web application" client ID from Google Cloud Console (see SETUP.md).
// Leave empty to run without cloud sync.
export const GOOGLE_CLIENT_ID = '430101064215-eut4f8poo02dfccclu2bkdlunpqk8k6i.apps.googleusercontent.com';

// The app's own address. Each must exactly match an "Authorized redirect URI" registered for the client ID.
// The vault lives at vault.ngangom.org.uk (its own origin, apart from the other GitHub Pages projects);
// the GitHub address is kept only while devices move over.
export const HOME = 'https://vault.ngangom.org.uk/';
const KNOWN = { 'vault.ngangom.org.uk': HOME, 'ngangom01.github.io': 'https://ngangom01.github.io/Never-Forget/' };
export const APP_URL = KNOWN[location.hostname] || HOME;
export const OLD_ADDRESS = location.hostname === 'ngangom01.github.io';

// Token helper (worker/token-broker.js on Cloudflare) that keeps a lasting Google sign-in.
// Empty: the app falls back to 1-hour sign-ins renewed by a quick redirect.
export const TOKEN_BROKER = 'https://token.ngangom.org.uk';
