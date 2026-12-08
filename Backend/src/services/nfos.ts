import type pg from 'pg';
import { readNfo, readNfos, type NfoQuery } from '../repositories/nfos.js';
import { isIsoDate, positiveInteger } from '../utils/http.js';

export function parseNfoQuery(raw: Record<string, unknown>): NfoQuery|null {
  if (Object.keys(raw).some(key => !['page','limit','listed','search','launch_from','launch_to','closure_from','closure_to'].includes(key))) return null;
  const page = positiveInteger(raw.page,1,1000000), limit = positiveInteger(raw.limit,20,100);
  if (page===null || limit===null || (raw.listed!==undefined && !['true','false','all'].includes(raw.listed as string))) return null;
  if (raw.search!==undefined && (typeof raw.search!=='string' || raw.search.length>120 || /[\x00-\x1f\x7f]/.test(raw.search))) return null;
  const dates = ['launch_from','launch_to','closure_from','closure_to'].map(key => raw[key] ?? null);
  if (dates.some(value => value!==null && (!isIsoDate(value) || value.startsWith('0000-')))) return null;
  const [launchFrom,launchTo,closureFrom,closureTo] = dates as (string|null)[];
  if (launchFrom && launchTo && launchFrom>launchTo || closureFrom && closureTo && closureFrom>closureTo) return null;
  return { page,limit,listed: raw.listed==='all' ? null : raw.listed!=='false', search: (raw.search as string|undefined)?.trim() ?? '',
    launchFrom: launchFrom ?? null,launchTo: launchTo ?? null,closureFrom: closureFrom ?? null,closureTo: closureTo ?? null };
}
export function validNfoId(id: string): boolean {
  return /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id)<=9223372036854775807n;
}
export async function listNfos(pool: pg.Pool, query: NfoQuery, includeFixtures=false) {
  const result = await readNfos(pool,query,includeFixtures);
  return { success: true, data: result.data, pagination: { page:query.page,limit:query.limit,total:result.total,
    totalPages:Math.ceil(result.total/query.limit) } };
}
export async function nfoDetails(pool: pg.Pool, id: string, includeFixtures=false) {
  const data = await readNfo(pool,id,includeFixtures);
  return data ? { success:true,data } : null;
}
