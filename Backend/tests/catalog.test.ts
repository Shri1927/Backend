import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config/env.js';

test('new source funds expose NAV, details and charts without requiring a factsheet', async () => {
  const app = await buildApp(readConfig({ ...process.env, LOG_LEVEL: 'silent', INTERNAL_SCHEDULERS_ENABLED: 'false' }));
  try {
    const response = await app.inject('/api/analytics/category-comparison');
    assert.equal(response.statusCode, 200);
    const catalogue = response.json();
    const slugs = [
      'select-equity-ex-top-100-long-short-fund', 'msif-equity-long-short-fund',
      'eminence-hybrid-long-short-fund', 'summit-active-asset-allocator-long-short-fund',
    ];
    for (const slug of slugs) {
      const fund = catalogue.funds.find((item: { slug: string }) => item.slug === slug);
      assert.ok(fund, `Missing catalogue fund: ${slug}`);
      assert.equal(typeof fund.latestNav, 'number');
      assert.ok(fund.latestDate);
      assert.ok(fund.amc);
      assert.notEqual(fund.categoryId, 'other');
      assert.equal(fund.plan, 'Regular');
      assert.equal(fund.option, 'Growth');
      const details = await app.inject(`/api/funds/${slug}`);
      assert.equal(details.statusCode, 200);
      const variants = details.json().data.schemes;
      assert.ok(variants.some((item: { option: string }) => item.option === 'Growth'));
      assert.ok(variants.every((item: { plan: string }) => item.plan === 'Regular'));
      const chart = await app.inject(`/api/analytics/trend?fund_id=${fund.id}&from_date=2000-01-01`);
      assert.equal(chart.statusCode, 200);
      assert.ok(chart.json().series.length > 0, `Missing chart data: ${slug}`);
      assert.equal(chart.json().fund.slug, slug);
    }
    assert.equal(new Set(catalogue.funds.map((item: { id: number }) => item.id)).size, catalogue.funds.length);
  } finally { await app.close(); }
});
