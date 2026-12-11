export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const E164_INDIA_REGEX = /^\+91[6-9][0-9]{9}$/;
export const VALID_NAME_REGEX = /^[\p{L}][\p{L}\s.'-]{1,199}$/u;
export const NAME_VALIDATION_MESSAGE =
  'Name must be 2–200 characters and may only contain letters, spaces, periods, apostrophes, and hyphens.';

/**
 * Validate normalized full name characters and length.
 * @param {string} name
 * @returns {boolean}
 */
export function isValidName(name) {
  const normalized = normalizeName(name);
  return VALID_NAME_REGEX.test(normalized);
}

/**
 * Trim and collapse internal whitespace for Unicode names.
 * @param {string} name
 * @returns {string}
 */
export function normalizeName(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ');
}

/**
 * Normalize PAN to trimmed uppercase.
 * @param {string} pan
 * @returns {string}
 */
export function normalizePan(pan) {
  return String(pan ?? '').trim().toUpperCase();
}

/**
 * Normalize Indian mobile number to E.164 (+91XXXXXXXXXX).
 * Accepts 10 digits, 0-prefixed 11 digits, 91-prefixed 12 digits, or +91-prefixed.
 * @param {string} mobile
 * @returns {string}
 */
export function normalizeMobile(mobile) {
  const cleaned = String(mobile ?? '').trim().replace(/[\s\-()]/g, '');
  if (/^\+91[6-9][0-9]{9}$/.test(cleaned)) return cleaned;
  if (/^91[6-9][0-9]{9}$/.test(cleaned)) return `+${cleaned}`;
  if (/^0[6-9][0-9]{9}$/.test(cleaned)) return `+91${cleaned.slice(1)}`;
  if (/^[6-9][0-9]{9}$/.test(cleaned)) return `+91${cleaned}`;
  return cleaned;
}

/**
 * Normalize email address (trim and lowercase).
 * @param {string} email
 * @returns {string}
 */
export function normalizeEmail(email) {
  return String(email ?? '').trim().toLowerCase();
}

/**
 * Detect whether login identifier is PAN or MOBILE.
 * @param {string} identifier
 * @returns {{ type: 'PAN'|'MOBILE', normalized: string } | null}
 */
export function classifyLoginIdentifier(identifier) {
  const panCandidate = normalizePan(identifier);
  if (PAN_REGEX.test(panCandidate)) {
    return { type: 'PAN', normalized: panCandidate };
  }

  const mobileCandidate = normalizeMobile(identifier);
  if (E164_INDIA_REGEX.test(mobileCandidate)) {
    return { type: 'MOBILE', normalized: mobileCandidate };
  }

  return null;
}

