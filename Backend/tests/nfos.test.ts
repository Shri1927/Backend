import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import type pg from 'pg';
import { registerNfoRoutes } from '../src/routes/nfos.js';
import { parseNfoQuery, validNfoId } from '../src/services/nfos.js';
import { readConfig } from '../src/config/env.js';
import { createPool } from '../src/config/database.js';

const offer = { id:'9007199254740993',investment_strategy:'Synthetic strategy',sif_name:'Synthetic SIF',
  investment_objective:'Full objective\nSecond paragraph',investment_strategy_type:'Open-ended',investment_strategy_category:'Equity',
  launch_date:'2026-12-15',earliest_closure_date:'2026-12-20',offer_closure_date:null,load_details:'Full conditions',
  offer_price:'10.000000',minimum_subscription_amount:'1000000.000001',website_url:null,scheme_information_document_url:'https://example.com/sid.pdf',
  is_listed:true,source:{synthetic:true,label:'Local Test Data — Not Actual Fund Information'} };
function appWith(query: (sql:string,args:unknown[]) => Promise<unknown>) {
  const app = Fastify(); registerNfoRoutes(app,{query} as unknown as pg.Pool);return app;
}
test('NFO default listing and exact string/date/decimal public contract',async () => {
  const app = appWith(async () => ({rows:[{data:[offer],total:1}]}));
  try {
    const response = await app.inject('/api/nfos');assert.equal(response.statusCode,200);
    const body = response.json();assert.deepEqual(body.pagination,{page:1,limit:20,total:1,totalPages:1});
    assert.deepEqual(body.data[0],offer);assert.equal(typeof body.data[0].minimum_subscription_amount,'string');
  } finally {await app.close();}
});
test('NFO detail retains bigint strings and nullable fields',async () => {
  const app=appWith(async (sql,args) => {assert.match(sql,/nfo_id=\$1::bigint/);assert.deepEqual(args,[offer.id,false]);return {rows:[offer]};});
  try {assert.deepEqual((await app.inject(`/api/nfos/${offer.id}`)).json().data,offer);} finally {await app.close();}
});
test('NFO ID rejects invalid values and bigint overflow before SQL',async () => {
  const app=appWith(async () => {throw Error('Must not query');});
  try {for (const id of ['0','-1','1.0','abc','9223372036854775808','001','1e3']) assert.equal((await app.inject(`/api/nfos/${id}`)).statusCode,400);}
  finally {await app.close();}
  assert.equal(validNfoId('9223372036854775807'),true);
});
test('NFO unknown detail returns 404',async () => {
  const app=appWith(async () => ({rows:[]}));try {assert.equal((await app.inject('/api/nfos/123')).statusCode,404);} finally {await app.close();}
});
test('NFO pagination, literal search and filters are parameterized',async () => {
  const search="' OR 1=1 --_%";
  const app=appWith(async (sql,args) => {
    assert.ok(!sql.includes(search));assert.match(sql,/offer_closure_date >= \$4/);assert.match(sql,/NULLS LAST,nfo_id DESC/);
    assert.equal(args[0],false);assert.equal(args[1],'2026-01-01');assert.equal(args[3],'2026-02-01');
    assert.equal(args[5],"%' OR 1=1 --\\_\\%%");assert.deepEqual(args.slice(6,8),[2,2]);assert.equal(args[8],false);return {rows:[{data:[],total:5}]};
  });
  try {const response=await app.inject({url:'/api/nfos',query:{page:'2',limit:'2',listed:'false',launch_from:'2026-01-01',closure_from:'2026-02-01',search}});
    assert.equal(response.statusCode,200);assert.deepEqual(response.json().pagination,{page:2,limit:2,total:5,totalPages:3});}
  finally {await app.close();}
});
test('NFO listing supports all and explicit empty results',async () => {
  const app=appWith(async (_sql,args) => {assert.equal(args[0],null);return {rows:[{data:[],total:0}]};});
  try {const body=(await app.inject('/api/nfos?listed=all')).json();assert.deepEqual(body.data,[]);assert.equal(body.pagination.totalPages,0);} finally {await app.close();}
});
test('NFO invalid query combinations return 400 before SQL',async () => {
  const app=appWith(async () => {throw Error('Must not query');});
  try {for (const query of ['page=0','limit=101','listed=yes','launch_from=0000-01-01','launch_from=2026-02-30','closure_from=2026-12-20&closure_to=2026-12-01','launch_from=2026-12-20&launch_to=2026-12-01','search='+ 'x'.repeat(121),'unknown=1','page=1&page=2']) {
    assert.equal((await app.inject(`/api/nfos?${query}`)).statusCode,400,query);
  }} finally {await app.close();}
  assert.equal(parseNfoQuery({search:['a','b']}),null);
});
test('NFO database failures return sanitized 503 for both routes',async () => {
  const app=appWith(async () => {throw Error('postgres://secret:password@private-host');});
  try {for (const path of ['/api/nfos','/api/nfos/1']) {
    const response=await app.inject(path);assert.equal(response.statusCode,503);assert.doesNotMatch(response.body,/password|private-host/);
  }} finally {await app.close();}
});
test('real local NFO reader returns exact public fields with full text and stable pagination',async () => {
  const config=readConfig();
  assert.ok(['127.0.0.1','localhost','::1'].includes(config.database.host));assert.ok(['sif_research_local','sif_nfo_test'].includes(config.database.database));
  const pool=createPool(config),app=Fastify();registerNfoRoutes(app,pool);
  try {
    const identity=(await pool.query('SELECT current_database() AS name')).rows[0];assert.equal(identity.name,config.database.database);
    const response=await app.inject('/api/nfos?listed=all&limit=1');assert.equal(response.statusCode,200);
    const list=response.json();
    if (list.data.length) {
      const data=(await app.inject(`/api/nfos/${list.data[0].id}`)).json().data;
      assert.equal(Object.keys(data).length,17);
      for (const key of ['source_offer_key','raw_fields','content_sha256','last_seen_run_id','source_code']) assert.equal(data[key],undefined);
      assert.match(data.offer_price,/^\d+\.\d{6}$/);assert.match(data.launch_date,/^\d{4}-\d{2}-\d{2}$/);
    }
    const empty=await app.inject('/api/nfos?search=definitely-no-synthetic-offer-matches-721');
    assert.deepEqual(empty.json().data,[]);assert.equal(empty.json().pagination.total,0);
  } finally {await app.close();await pool.end();}
});
test('real application endpoints exclude synthetic offers from every listing filter and direct IDs',async () => {
  const config=readConfig();assert.equal(config.database.host,'127.0.0.1');
  assert.ok(['sif_research_local','sif_nfo_test'].includes(config.database.database));
  const pool=createPool(config),app=Fastify();registerNfoRoutes(app,pool);
  try {
    for(const listed of ['true','false','all']){
      const body=(await app.inject(`/api/nfos?listed=${listed}`)).json();
      assert.ok(body.data.every((item:{source:{synthetic:boolean}})=>!item.source.synthetic));
    }
    const fixture=(await pool.query("SELECT nfo_id::text AS id FROM public.sif_nfo_offers WHERE source_code='LOCAL_NFO_FIXTURE' LIMIT 1")).rows[0];
    if(fixture)assert.equal((await app.inject(`/api/nfos/${fixture.id}`)).statusCode,404);
  }finally{await app.close();await pool.end();}
});
