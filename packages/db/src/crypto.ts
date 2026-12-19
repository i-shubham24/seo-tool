import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface EncryptedPayload {
  encryptedRefreshToken: string;
  encryptionIv: string;
  encryptionAuthTag: string;
}

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

function getMasterKey(): Buffer {
  const hex = process.env.ENCRYPTION_MASTER_KEY;
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(
      'ENCRYPTION_MASTER_KEY must be a 64-character hex string (32 bytes)'
    );
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Encrypts sensitive OAuth refresh tokens or API keys using AES-256-GCM.
 */
export function encryptSecret(plaintext: string): EncryptedPayload {
  if (!plaintext) {
    throw new Error('Cannot encrypt empty secret');
  }
  const key = getMasterKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedRefreshToken: encrypted.toString('base64'),
    encryptionIv: iv.toString('base64'),
    encryptionAuthTag: authTag.toString('base64'),
  };
}

/**
 * Decrypts AES-256-GCM encrypted credential material.
 * Throws if the auth tag or ciphertext has been tampered with.
 */
export function decryptSecret(payload: EncryptedPayload): string {
  const key = getMasterKey();
  const iv = Buffer.from(payload.encryptionIv, 'base64');
  const authTag = Buffer.from(payload.encryptionAuthTag, 'base64');
  const ciphertext = Buffer.from(payload.encryptedRefreshToken, 'base64');

  if (iv.length !== IV_BYTES) {
    throw new Error('Invalid AES-256-GCM IV length');
  }
  if (authTag.length !== 16) {
    throw new Error('Invalid AES-256-GCM auth tag length');
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
