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
