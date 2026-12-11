import { normalizeName, normalizePan } from '../../utils/normalizers.js';

/**
 * Target canonical fields supported by the configurable mapping engine.
 */
export const TARGET_INVESTMENT_FIELDS = [
  'investor_pan',
  'investor_name',
  'investor_reference',
  'folio_number',
  'amc_code',
  'amc_name',
  'scheme_code',
  'scheme_name',
  'strategy_code',
  'isin',
  'investment_category',
  'transaction_reference',
  'transaction_type',
  'transaction_date',
  'posting_date',
  'transaction_amount',
  'transaction_units',
  'transaction_nav',
  'transaction_status',
  'reversal_reference',
];

function applyNormalization(value, targetField, rules = {}) {
  if (value === null || value === undefined) return null;
  let str = String(value).trim();
  if (!str) return null;

  if (targetField === 'investor_pan') {
    return normalizePan(str);
  }
  if (targetField === 'investor_name') {
    return normalizeName(str);
  }
  if (targetField === 'isin' || targetField === 'amc_code' || targetField === 'strategy_code') {
    return str.toUpperCase();
  }
  if (targetField === 'transaction_type' || targetField === 'transaction_status') {
    const upper = str.toUpperCase();
    const aliases = rules.txnTypeAliases || {};
    return targetField === 'transaction_type' && aliases[upper] ? aliases[upper] : upper;
  }
  // Preserve leading zeros on folio_number, scheme_code, transaction_reference, numeric decimal strings
  return str;
}

/**
 * Verify that an extracted DBF file matches a configured MappingProfile.
 * Never guesses unknown schemas.
 */
export function verifyMappingCompatibility(parsedFile, mappingProfile) {
  if (!mappingProfile || !mappingProfile.fieldMappings) {
    return { ok: false, reason: 'No active mapping profile configured for this report source.' };
  }

  const expectedSig = mappingProfile.dbfColumnSignature;
  if (expectedSig && typeof expectedSig === 'object') {
    if (expectedSig.signature && expectedSig.signature !== parsedFile.schemaSignature) {
      return {
        ok: false,
        reason: `DBF schema signature mismatch (expected ${expectedSig.signature}, got ${parsedFile.schemaSignature}).`,
      };
    }
    if (Array.isArray(expectedSig.requiredSourceColumns)) {
      const actualCols = new Set((parsedFile.fields || []).map((f) => f.name.toUpperCase()));
      const missing = expectedSig.requiredSourceColumns.filter(
        (c) => !actualCols.has(String(c).toUpperCase()),
      );
      if (missing.length > 0) {
        return {
          ok: false,
          reason: `Missing expected DBF columns: ${missing.join(', ')}`,
        };
      }
    }
  }

  const sourceColsUpper = new Set((parsedFile.fields || []).map((f) => f.name.toUpperCase()));
  const mappings = mappingProfile.fieldMappings;
  const requiredTargets = Array.isArray(mappingProfile.requiredFields)
    ? mappingProfile.requiredFields
    : [];

  for (const target of requiredTargets) {
    const sourceCol = mappings[target];
    if (!sourceCol || !sourceColsUpper.has(String(sourceCol).toUpperCase())) {
      return {
        ok: false,
        reason: `Required target field '${target}' mapped to missing source column '${sourceCol || ''}'.`,
      };
    }
  }

  return { ok: true };
}

/**
 * Map a single raw DBF row using a MappingProfile's versioned fieldMappings.
 */
export function mapDbfRecord(rawData, mappingProfile) {
  const mappings = mappingProfile.fieldMappings || {};
  const rules = mappingProfile.normalizationRules || {};

  // Build case-insensitive lookup over raw DBF keys
  const rowLookup = new Map();
  for (const [k, v] of Object.entries(rawData || {})) {
    rowLookup.set(k.toUpperCase(), v);
  }

  const mapped = {};
  for (const [targetField, sourceCol] of Object.entries(mappings)) {
    if (!sourceCol) continue;
    const rawVal = rowLookup.get(String(sourceCol).toUpperCase());
    mapped[targetField] = applyNormalization(rawVal, targetField, rules);
  }

  return mapped;
}
