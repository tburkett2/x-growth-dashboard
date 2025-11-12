// pkce.js
// Minimal helpers to generate a PKCE pair (code_verifier + S256 code_challenge)
// We use Node's crypto to avoid extra deps.

import crypto from 'crypto';

export function randomString(bytes = 64) {
    return crypto.randomBytes(bytes).toString('base64url');
}

export function toBase64Url(input) {
    return input.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function makePkcePair() {
    const code_verifier = randomString(64);
    const hashed = crypto.createHash('sha256').update(code_verifier).digest('base64');
    const code_challenge = toBase64Url(hashed);
    return { code_verifier, code_challenge };
}
