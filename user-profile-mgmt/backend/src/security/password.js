import argon2 from 'argon2';

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MiB
  timeCost: 3,
  parallelism: 1,
};

const COMMON_PASSWORDS = new Set([
  'password1234',
  '123456789012',
  'qwertyuiop12',
  'sifguru12345',
  'admin1234567',
  'welcome12345',
  'letmein12345',
  'password@123',
  'iloveyou1234',
  'abc123456789',
]);

/**
 * Check if password is on a small list of known compromised/common passwords.
 * @param {string} password
 * @returns {boolean}
 */
export function isCommonPassword(password) {
  return COMMON_PASSWORDS.has(String(password).toLowerCase());
}

/**
 * Hash a password using Argon2id.
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function hashPassword(password) {
  return argon2.hash(password, ARGON2_OPTIONS);
}

/**
 * Verify a password against an Argon2id hash.
 * @param {string} hash
 * @param {string} password
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(hash, password) {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

/**
 * Check if an existing hash should be upgraded to current Argon2id parameters.
 * @param {string} hash
 * @returns {boolean}
 */
export function needsRehash(hash) {
  return argon2.needsRehash(hash, ARGON2_OPTIONS);
}
