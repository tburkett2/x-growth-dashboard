import crypto from 'crypto';
import { randomString, toBase64Url, makePkcePair } from '../pkce.js';

describe('randomString', () => {
    test('generates base64url string without padding', () => {
        const value = randomString(32);
        expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(value.includes('=')).toBe(false);
    });

    test('respects byte length parameter', () => {
        const short = randomString(16);
        const long = randomString(64);
        expect(long.length).toBeGreaterThan(short.length);
    });
});

describe('toBase64Url', () => {
    test('replaces + and / and strips padding', () => {
        const input = 'abc+/=';
        expect(toBase64Url(input)).toBe('abc-_');
    });
});

describe('makePkcePair', () => {
    test('produces challenge derived from verifier', async () => {
        const { code_verifier, code_challenge } = await makePkcePair();
        const expected = crypto
            .createHash('sha256')
            .update(code_verifier)
            .digest('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');
        expect(code_challenge).toBe(expected);
    });

    test('generates sufficiently long verifier', async () => {
        const { code_verifier } = await makePkcePair();
        expect(code_verifier.length).toBeGreaterThanOrEqual(86);
    });
});
