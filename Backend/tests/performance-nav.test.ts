import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type pg from 'pg';
import { createPool } from '../src/config/database.js';
import { readConfig } from '../src/config/env.js';
import { readPerformanceNav } from '../src/repositories/funds.js';

test('compact analytics reads preserve every ordered NAV and the fund filter', async () => {
  const pool = createPool(readConfig());
  const connection = await pool.connect();
  try {
    await connection.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const reader = { query: connection.query.bind(connection) } as unknown as pg.Pool;
    const toDate = '2026-11-06';
    const columns = ['displayOrder', 'fundId', 'fullName', 'slug', 'source', 'schemeCode', 'date', 'nav'] as const;
    // Compare every byte of every original row without transferring the repeated
    // metadata that makes the original query time out on a slow connection.
    const encodedColumns = columns.map((column) =>
      `encode(convert_to("${column}"::text,'UTF8'),'hex')`).join(" || ':' || ");
    const expected = (await connection.query<{ count: number; digest: string }>(`
      SELECT count(*)::integer AS count,
             md5(string_agg(${encodedColumns}, E'\\n' ORDER BY "displayOrder",date)) AS digest
      FROM (
      SELECT c.reference_fund_id AS "displayOrder",f.fund_id::integer AS "fundId",
             f.canonical_name AS "fullName",f.slug,c.preferred_source AS source,
             c.preferred_scheme_code::integer AS "schemeCode",
             n.nav_date::text AS date,n.nav::text
      FROM public.app_performance_config c
      JOIN public.app_funds f USING(fund_id)
      JOIN public.tigzig_schemes s
        ON (s.source,s.scheme_code)=(c.preferred_source,c.preferred_scheme_code)
      JOIN public.tigzig_scheme_nav n
        ON (n.source,n.scheme_code)=(c.preferred_source,c.preferred_scheme_code)
      WHERE c.selection_verified AND c.mapping_confidence IN ('high','medium')
        AND f.status='active' AND s.scheme_plan='Regular' AND s.scheme_option='Growth'
        AND n.nav_date <= $1::date
      ORDER BY c.reference_fund_id,n.nav_date) original`, [toDate])).rows[0]!;
    const actual = await readPerformanceNav(reader, toDate);
    assert.ok(expected.count > 0);
    assert.equal(actual.length, expected.count);
    const encoded = actual.map((row) => columns.map((column) =>
      Buffer.from(String(row[column]), 'utf8').toString('hex')).join(':')).join('\n');
    assert.equal(createHash('md5').update(encoded).digest('hex'), expected.digest);
    const referenceFundId = actual[0]!.displayOrder;
    assert.deepEqual(await readPerformanceNav(reader, toDate, referenceFundId),
      actual.filter((row) => row.displayOrder === referenceFundId));
    assert.deepEqual(await readPerformanceNav(reader, toDate, 2147483647), []);
  } finally {
    await connection.query('ROLLBACK');
    connection.release();
    await pool.end();
  }
});
