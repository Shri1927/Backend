import crypto from 'node:crypto';
import { env } from '../config/env.js';

const CURRENT_KEY_VERSION = 1;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function getKeyBuffer(hexOrStringKey) {
  if (/^[0-9a-fA-F]{64}$/.test(hexOrStringKey)) {
    return Buffer.from(hexOrStringKey, 'hex');
  }
  // Derive deterministic 32-byte key if non-hex secret is provided in dev/test
  return crypto.createHash('sha256').update(hexOrStringKey, 'utf8').digest();
}

/**
 * Encrypt plaintext with AES-256-GCM.
 * Envelope format: [1-byte version][12-byte IV][16-byte authTag][ciphertext]
 * @param {string} plaintext
 * @returns {Buffer}
 */
export function encrypt(plaintext) {
  const key = getKeyBuffer(env.FIELD_ENCRYPTION_KEY);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  const encrypted = Buffer.concat([
    cipher.update(String(plaintext), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([
    Buffer.from([CURRENT_KEY_VERSION]),
    iv,
    authTag,
    encrypted,
  ]);
}

/**
 * Decrypt AES-256-GCM envelope buffer.
 * @param {Buffer|Uint8Array} envelope
 * @returns {string}
 */
export function decrypt(envelope) {
  const buf = Buffer.isBuffer(envelope) ? envelope : Buffer.from(envelope);
  if (buf.length < 1 + IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error('Invalid encrypted payload');
  }

  const version = buf[0];
  if (version !== CURRENT_KEY_VERSION) {
    throw new Error(`Unsupported encryption key version: ${version}`);
  }

  const iv = buf.subarray(1, 1 + IV_LENGTH);
  const authTag = buf.subarray(1 + IV_LENGTH, 1 + IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = buf.subarray(1 + IV_LENGTH + AUTH_TAG_LENGTH);

  const key = getKeyBuffer(env.FIELD_ENCRYPTION_KEY);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/**
 * Compute 32-byte keyed HMAC-SHA256 for deterministic lookup.
 * @param {string} value
 * @param {string} [keySecret]
 * @returns {Buffer}
 */
export function hmac(value, keySecret = env.IDENTIFIER_HMAC_KEY) {
  const key = getKeyBuffer(keySecret);
  return crypto.createHmac('sha256', key).update(String(value), 'utf8').digest();
}

/**
 * Constant-time HMAC verification.
 * @param {string} value
 * @param {Buffer|Uint8Array} expectedHmac
 * @param {string} [keySecret]
 * @returns {boolean}
 */
export function verifyHmac(value, expectedHmac, keySecret = env.IDENTIFIER_HMAC_KEY) {
  const actual = hmac(value, keySecret);
  const expected = Buffer.isBuffer(expectedHmac) ? expectedHmac : Buffer.from(expectedHmac);
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

/**
 * Cryptographically random 6-digit zero-padded OTP code.
 * @returns {string}
 */
export function generateOtpCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

/**
 * Keyed HMAC-SHA256 for OTP bound to challengeId, purpose, and normalized destination.
 * @param {string} code
 * @param {string} challengeId
 * @param {string} purpose
 * @param {string} destination
 * @returns {Buffer}
 */
export function hashOtp(code, challengeId, purpose, destination) {
  const payload = `${challengeId}|${purpose}|${destination}|${code}`;
  return hmac(payload, env.OTP_HMAC_KEY);
}

/**
 * Constant-time OTP verification.
 * @param {string} code
 * @param {Buffer|Uint8Array} expectedHash
 * @param {string} challengeId
 * @param {string} purpose
 * @param {string} destination
 * @returns {boolean}
 */
export function verifyOtp(code, expectedHash, challengeId, purpose, destination) {
  const actual = hashOtp(code, challengeId, purpose, destination);
  const expected = Buffer.isBuffer(expectedHash) ? expectedHash : Buffer.from(expectedHash);
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

/**
 * Generate a high-entropy opaque token (URL-safe base64url).
 * @param {number} [byteLength=32]
 * @returns {string}
 */
export function generateOpaqueToken(byteLength = 32) {
  return crypto.randomBytes(byteLength).toString('base64url');
}

/**
 * SHA-256 hash of an opaque token for storage at rest.
 * @param {string} token
 * @returns {Buffer}
 */
export function hashOpaqueToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest();
}

export function maskPan(pan) {
  if (!pan || pan.length !== 10) return 'XXXXXXXXXX';
  return `XXXXX${pan.slice(5)}`;
}

export function maskMobile(mobile) {
  if (!mobile || mobile.length < 4) return '******';
  return `${'*'.repeat(Math.max(4, mobile.length - 4))}${mobile.slice(-4)}`;
}

export function maskEmail(email) {
  if (!email || !email.includes('@')) return '***@***';
  const [local, domain] = email.split('@');
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}
