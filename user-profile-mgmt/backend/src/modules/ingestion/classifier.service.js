import { env } from '../../config/env.js';

let cachedCatalog = { fetchedAt: 0, entries: [] };
const CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Fetch verified SIF scheme catalog via the existing Research API over HTTP.
 * Never connects directly to the Research PostgreSQL database.
 */
export async function getSifCatalog({ fetchImpl = fetch } = {}) {
  const now = Date.now();
  if (cachedCatalog.entries.length > 0 && now - cachedCatalog.fetchedAt < CACHE_TTL_MS) {
    return cachedCatalog.entries;
  }
  if (!env.SIF_API_BASE_URL) {
    return cachedCatalog.entries;
  }

  try {
    const url = `${env.SIF_API_BASE_URL.replace(/\/+$/, '')}/api/analytics/category-comparison`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return cachedCatalog.entries;
    const body = await res.json();
    const funds = Array.isArray(body?.data?.funds) ? body.data.funds : [];
    cachedCatalog = { fetchedAt: now, entries: funds };
    return funds;
  } catch {
    return cachedCatalog.entries;
  }
}

export function resetSifCatalogCache() {
  cachedCatalog = { fetchedAt: 0, entries: [] };
}

/**
 * Classify an extracted investment record as SIF, MUTUAL_FUND, or UNKNOWN.
 * Never classifies an unidentified scheme as SIF.
 */
export function classifyInvestmentScheme(record, sifCatalog = []) {
  const explicitCat = String(record.investment_category || '').trim().toUpperCase();
  const schemeCode = String(record.scheme_code || '').trim().toUpperCase();
  const schemeName = String(record.scheme_name || '').trim().toLowerCase();
  const isin = String(record.isin || '').trim().toUpperCase();
  const strategyCode = String(record.strategy_code || '').trim().toUpperCase();

  // Check verified SIF catalog first
  const matchedSif = sifCatalog.find((fund) => {
    const fundSlug = String(fund.slug || '').toUpperCase();
    const fundName = String(fund.name || '').toLowerCase();
    const regCode = fund.regularSchemeCode ? String(fund.regularSchemeCode).toUpperCase() : null;
    const dirCode = fund.directSchemeCode ? String(fund.directSchemeCode).toUpperCase() : null;
    const fundIsins = Array.isArray(fund.isins) ? fund.isins.map((i) => String(i).toUpperCase()) : [];

    if (isin && fundIsins.includes(isin)) return true;
    if (schemeCode && (schemeCode === regCode || schemeCode === dirCode)) return true;
    if (strategyCode && fundSlug && strategyCode === fundSlug) return true;
    if (schemeName && fundName && (schemeName === fundName || schemeName.includes(fundName))) return true;
    return false;
  });

  if (matchedSif) {
    return { category: 'SIF', matchedSlug: matchedSif.slug || null };
  }

  if (explicitCat === 'MUTUAL_FUND' || explicitCat === 'MF' || explicitCat === 'REGULAR_MF') {
    return { category: 'MUTUAL_FUND', matchedSlug: null };
  }

  if (explicitCat === 'SIF') {
    // Even if labeled SIF in source, require verified catalog match when catalog is populated
    if (sifCatalog.length === 0 && (schemeCode || schemeName)) {
      return { category: 'UNKNOWN', matchedSlug: null };
    }
    return { category: 'UNKNOWN', matchedSlug: null };
  }

  if (!schemeCode && !schemeName && !isin) {
    return { category: 'UNKNOWN', matchedSlug: null };
  }

  return { category: 'UNKNOWN', matchedSlug: null };
}
