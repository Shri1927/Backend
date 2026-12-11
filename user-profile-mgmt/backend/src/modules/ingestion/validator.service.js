import Decimal from 'decimal.js';
import { z } from 'zod';
import { PAN_REGEX } from '../../utils/normalizers.js';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

function parseExactDecimal(raw, { fieldName }) {
  if (raw === null || raw === undefined || raw === '') {
    return { ok: false, error: `${fieldName} is required.` };
  }
  try {
    const d = new Decimal(String(raw).replace(/,/g, '').trim());
    if (!d.isFinite()) {
      return { ok: false, error: `${fieldName} must be a finite decimal.` };
    }
    return { ok: true, value: d };
  } catch {
    return { ok: false, error: `${fieldName} is not a valid decimal number.` };
  }
}

const baseRecordSchema = z.object({
  investor_pan: z.string().regex(PAN_REGEX, 'Valid 10-character PAN is required.'),
  investor_name: z.string().min(1).max(200).nullable().optional(),
  folio_number: z.string().min(1, 'Folio number is required.').max(60),
  amc_code: z.string().min(1, 'AMC code is required.').max(40),
  amc_name: z.string().min(1, 'AMC name is required.').max(150),
  scheme_code: z.string().min(1, 'Scheme code is required.').max(60),
  scheme_name: z.string().min(1, 'Scheme name is required.').max(255),
  strategy_code: z.string().max(60).nullable().optional(),
  isin: z.string().max(20).nullable().optional(),
  transaction_reference: z.string().min(1, 'Transaction reference is required.').max(120),
  transaction_type: z.string().min(1, 'Transaction type is required.').max(60),
  transaction_date: z.string().regex(isoDateRegex, 'Transaction date must be YYYY-MM-DD.'),
  posting_date: z.string().regex(isoDateRegex).nullable().optional(),
  transaction_status: z.string().min(1).max(40).default('CONFIRMED'),
  reversal_reference: z.string().max(120).nullable().optional(),
});

const REVERSAL_TYPES = new Set([
  'REVERSAL',
  'REJECTION',
  'REVERSED',
  'CANCELLED',
  'CHARGEBACK',
  'REDEMPTION_REVERSAL',
  'PURCHASE_REVERSAL',
]);

/**
 * Validate a mapped investment record using Zod + Decimal.js exact arithmetic.
 * Allows negative/zero amounts and units for reversals or zero-value adjustments.
 */
export function validateMappedRecord(mapped, mappingProfile = {}) {
  const errors = [];

  const parsed = baseRecordSchema.safeParse({
    ...mapped,
    transaction_status: mapped.transaction_status || 'CONFIRMED',
  });

  if (!parsed.success) {
    for (const issue of parsed.error.issues || []) {
      errors.push({ field: issue.path.join('.'), message: issue.message });
    }
  }

  const txnType = String(mapped.transaction_type || '').toUpperCase();
  const allowedTypes = Array.isArray(mappingProfile.allowedTxnTypes)
    ? mappingProfile.allowedTxnTypes.map((t) => String(t).toUpperCase())
    : [];
  if (allowedTypes.length > 0 && txnType && !allowedTypes.includes(txnType)) {
    errors.push({
      field: 'transaction_type',
      message: `Unsupported transaction type '${txnType}'.`,
    });
  }

  const amountRes = parseExactDecimal(mapped.transaction_amount, { fieldName: 'transaction_amount' });
  if (!amountRes.ok) errors.push({ field: 'transaction_amount', message: amountRes.error });

  const unitsRes = parseExactDecimal(mapped.transaction_units, { fieldName: 'transaction_units' });
  if (!unitsRes.ok) errors.push({ field: 'transaction_units', message: unitsRes.error });

  let navDecimal = null;
  if (mapped.transaction_nav !== null && mapped.transaction_nav !== undefined && mapped.transaction_nav !== '') {
    const navRes = parseExactDecimal(mapped.transaction_nav, { fieldName: 'transaction_nav' });
    if (!navRes.ok) {
      errors.push({ field: 'transaction_nav', message: navRes.error });
    } else if (navRes.value.lt(0)) {
      errors.push({ field: 'transaction_nav', message: 'transaction_nav cannot be negative.' });
    } else {
      navDecimal = navRes.value;
    }
  }

  const isReversal =
    REVERSAL_TYPES.has(txnType) ||
    Boolean(mapped.reversal_reference) ||
    (amountRes.ok && amountRes.value.lt(0)) ||
    (unitsRes.ok && unitsRes.value.lt(0));

  // For standard non-reversal confirmed purchases/redemptions, disallow both amount and units being 0
  if (!isReversal && amountRes.ok && unitsRes.ok && amountRes.value.eq(0) && unitsRes.value.eq(0)) {
    errors.push({
      field: 'transaction_amount',
      message: 'Non-reversal transaction cannot have both zero amount and zero units.',
    });
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    record: {
      ...parsed.data,
      amount: amountRes.value.toFixed(4),
      units: unitsRes.value.toFixed(6),
      nav: navDecimal ? navDecimal.toFixed(6) : null,
      isReversal,
    },
  };
}
