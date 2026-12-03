import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import { generateOpaqueToken } from './encryption.js';

/**
 * Generate a new base32 TOTP secret.
 * @returns {string}
 */
export function generateTotpSecret() {
  return generateSecret();
}

/**
 * Build otpauth:// provisioning URI for authenticator apps.
 */
export function buildOtpAuthUri(secret, email) {
  return generateURI({
    secret,
    issuer: 'SIFGuru Admin',
    label: email,
  });
}

/**
 * Generate a PNG data URL QR code for TOTP enrollment.
 */
export async function generateQrDataUrl(uri) {
  return QRCode.toDataURL(uri);
}

/**
 * Verify a 6-digit TOTP code with +/- 1 step (30s) tolerance.
 * Returns { valid, timeStep }.
 */
export function verifyTotpCode(secret, totpCode) {
  const result = verifySync({
    secret,
    token: String(totpCode),
    epochTolerance: 30,
  });
  return {
    valid: Boolean(result?.valid),
    timeStep: result?.timeStep ?? null,
  };
}

/**
 * Generate single-use human-readable recovery codes (e.g. 8 codes).
 * @param {number} [count=8]
 * @returns {string[]}
 */
export function generateRecoveryCodes(count = 8) {
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    const raw = generateOpaqueToken(12).replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}
