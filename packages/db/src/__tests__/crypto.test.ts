import { describe, expect, it, beforeAll } from 'vitest';
import { decryptSecret, encryptSecret } from '../crypto.js';

describe('AES-256-GCM Credential Crypto', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_MASTER_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  });

  it('encrypts and decrypts a secret round-trip', () => {
    const secret = '1//0g-example-google-oauth-refresh-token';
    const encrypted = encryptSecret(secret);

    expect(encrypted.encryptedRefreshToken).not.toBe(secret);
    expect(encrypted.encryptionIv).toBeTruthy();
    expect(encrypted.encryptionAuthTag).toBeTruthy();

    const decrypted = decryptSecret(encrypted);
    expect(decrypted).toBe(secret);
  });

  it('fails cleanly when auth tag is tampered with', () => {
    const encrypted = encryptSecret('1//0g-sensitive-token');
    const tagBuf = Buffer.from(encrypted.encryptionAuthTag, 'base64');
    tagBuf[0] = (tagBuf[0] ?? 0) ^ 0xff;

    expect(() =>
      decryptSecret({
        ...encrypted,
        encryptionAuthTag: tagBuf.toString('base64'),
      })
    ).toThrow();
  });

  it('fails cleanly when ciphertext is tampered with', () => {
    const encrypted = encryptSecret('1//0g-sensitive-token');
    const cipherBuf = Buffer.from(encrypted.encryptedRefreshToken, 'base64');
    cipherBuf[0] = (cipherBuf[0] ?? 0) ^ 0xff;

    expect(() =>
      decryptSecret({
        ...encrypted,
        encryptedRefreshToken: cipherBuf.toString('base64'),
      })
    ).toThrow();
  });
});

describe('M10 CMS credential encryption', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_MASTER_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  });

  it('round-trips a JSON credential blob and never stores plaintext', () => {
    const creds = { username: 'editor', applicationPassword: 'abcd efgh ijkl mnop qrst uvwx' };
    const enc = encryptSecret(JSON.stringify(creds));
    expect(enc.encryptedRefreshToken).not.toContain('editor');
    expect(enc.encryptedRefreshToken).not.toContain('abcd');
    expect(JSON.parse(decryptSecret(enc))).toEqual(creds);
  });

  it('uses a fresh IV per encryption so identical secrets differ', () => {
    const a = encryptSecret('shpat_same_token_value_1234567890');
    const b = encryptSecret('shpat_same_token_value_1234567890');
    expect(a.encryptionIv).not.toBe(b.encryptionIv);
    expect(a.encryptedRefreshToken).not.toBe(b.encryptedRefreshToken);
  });

  it('rejects tampered ciphertext', () => {
    const enc = encryptSecret(JSON.stringify({ accessToken: 'shpat_abcdefghijklmnopqrstuvwxyz' }));
    const buf = Buffer.from(enc.encryptedRefreshToken, 'base64');
    buf[0] = (buf[0] ?? 0) ^ 0xff;
    expect(() => decryptSecret({ ...enc, encryptedRefreshToken: buf.toString('base64') })).toThrow();
  });
});
