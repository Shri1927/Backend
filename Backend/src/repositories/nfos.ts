import type pg from 'pg';

export interface NfoQuery {
  page: number; limit: number; listed: boolean|null; search: string;
  launchFrom: string|null; launchTo: string|null; closureFrom: string|null; closureTo: string|null;
}
// Explicit projection is also the public information boundary. Cast before JSON
// aggregation to preserve BIGINT identity, DATE and NUMERIC without JS rounding.
const projection = `nfo_id::text AS id, investment_strategy,sif_name,investment_objective,
 investment_strategy_type,investment_strategy_category,launch_date::text,earliest_closure_date::text,
 offer_closure_date::text,load_details,offer_price::text,minimum_subscription_amount::text,
 website_url,scheme_information_document_url,is_listed,
 jsonb_strip_nulls(jsonb_build_object(
   'offer_price',CASE WHEN field_presence->>'offer_price'='present_with_terms' THEN raw_fields->>'offer_price' END,
   'minimum_subscription_amount',CASE WHEN field_presence->>'minimum_subscription_amount'='present_with_terms' THEN raw_fields->>'minimum_subscription_amount' END
 )) AS amount_terms,
 jsonb_build_object('synthetic',source_code='LOCAL_NFO_FIXTURE','label',
 CASE WHEN source_code='LOCAL_NFO_FIXTURE' THEN 'Local Test Data — Not Actual Fund Information'
 ELSE 'AMFI India' END) AS source`;

export async function readNfos(pool: pg.Pool, query: NfoQuery, includeFixtures=false) {
  const pattern = query.search ? `%${query.search.replace(/[\\%_]/g, '\\$&')}%` : null;
  // Count and page share one PostgreSQL statement snapshot, including empty pages.
  const result = await pool.query<{ data: unknown[]; total: number }>(`WITH filtered AS MATERIALIZED (
   SELECT * FROM public.sif_nfo_offers WHERE ($1::boolean IS NULL OR is_listed=$1)
    AND (source_code='AMFI_SIF_NFO' OR ($9::boolean AND source_code='LOCAL_NFO_FIXTURE'))
    AND ($2::date IS NULL OR launch_date >= $2) AND ($3::date IS NULL OR launch_date <= $3)
    AND ($4::date IS NULL OR offer_closure_date >= $4) AND ($5::date IS NULL OR offer_closure_date <= $5)
    AND ($6::text IS NULL OR concat_ws(' ',investment_strategy,sif_name,investment_objective,
      investment_strategy_type,investment_strategy_category,load_details) ILIKE $6 ESCAPE '\\')
  ), page AS (SELECT ${projection} FROM filtered ORDER BY launch_date DESC NULLS LAST,nfo_id DESC LIMIT $7 OFFSET $8)
  SELECT COALESCE((SELECT json_agg(page) FROM page),'[]'::json) AS data,
    (SELECT count(*)::integer FROM filtered) AS total`,
  [query.listed,query.launchFrom,query.launchTo,query.closureFrom,query.closureTo,pattern,query.limit,(query.page-1)*query.limit,includeFixtures]);
  return result.rows[0]!;
}
export async function readNfo(pool: pg.Pool, id: string, includeFixtures=false) {
  return (await pool.query(`SELECT ${projection} FROM public.sif_nfo_offers WHERE nfo_id=$1::bigint
    AND (source_code='AMFI_SIF_NFO' OR ($2::boolean AND source_code='LOCAL_NFO_FIXTURE'))`,[id,includeFixtures])).rows[0] ?? null;
}
