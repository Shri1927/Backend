import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { scheduledSlot, retryTime, dueAttempt } from '../src/services/scheduler-clock.js';
import { readConfig } from '../src/config/env.js';
import { createPool } from '../src/config/database.js';
import { InternalScheduler, runWorker } from '../src/services/internal-scheduler.js';
import { workerEnvironment } from '../src/services/internal-scheduler.js';
import { appendNfoMonitor } from '../src/services/server-monitor.js';

test('production NFO import requires explicit opt-in and forwards it to Python', () => {
  const env = { NODE_ENV:'production', PGHOST:'aws-0-ap-southeast-1.pooler.supabase.com',
    PGDATABASE:'sif_research', PGEXPECTED_DATABASE:'sif_research', PGUSER:'reader', PGPASSWORD:'test-only',
    PGSSLMODE:'verify-full', ADMIN_API_KEY:'test-admin', AMFI_NFO_SYNC_ENABLED:'true', AMFI_NFO_SOURCE_MODE:'amfi' };
  assert.throws(() => readConfig(env), /AMFI_NFO_ALLOW_PUBLIC_IMPORT/);
  const enabled = {...env, AMFI_NFO_ALLOW_PUBLIC_IMPORT:'true'};
  const config = readConfig(enabled);
  assert.equal(config.nfo.allowPublicImport, true);
  assert.equal(workerEnvironment(config).AMFI_NFO_ALLOW_PUBLIC_IMPORT, 'true');
  for (const invalid of [
    {...enabled, AMFI_NFO_ALLOW_LOCAL_FIXTURES:'true'},
    {...enabled, AMFI_NFO_ALLOW_PUBLIC_LOCAL_IMPORT:'true'},
    {...enabled, AMFI_NFO_SOURCE_MODE:'fixture'},
    {...enabled, PGSSLMODE:'disable'},
    {...enabled, NODE_ENV:'development'},
  ]) assert.throws(() => readConfig(invalid));
});

test('four NFO slots and rollover use IST independently of host timezone',() => {
  for (const hour of ['01','07','13','19']) {
    const at=new Date(`2026-12-07T${hour}:45:00+05:30`);
    assert.equal(scheduledSlot('amfi_nfo',at).getTime(),at.getTime());
    assert.equal(scheduledSlot('amfi_nfo',new Date(at.getTime()-1),true).getTime(),at.getTime());
    assert.equal(scheduledSlot('amfi_nfo',at,true).getTime(),at.getTime()+6*3600000);
  }
});
test('existing NAV factsheet and benchmark slots remain unchanged',() => {
  const now=new Date('2026-12-07T13:47:00+05:30');
  assert.equal(scheduledSlot('nav',now).toISOString(),new Date('2026-12-07T12:00:00+05:30').toISOString());
  assert.equal(scheduledSlot('factsheets',now).toISOString(),new Date('2026-12-07T11:01:59+05:30').toISOString());
  assert.equal(scheduledSlot('benchmarks',now,true).toISOString(),new Date('2026-12-07T21:30:00+05:30').toISOString());
});
test('NFO uses existing three attempts and 5/10 minute backoff',() => {
  const now=new Date('2026-12-07T13:46:00+05:30');
  assert.equal(retryTime(1,now)!.getTime()-now.getTime(),5*60000);
  assert.equal(retryTime(2,now)!.getTime()-now.getTime(),10*60000);assert.equal(retryTime(3,now),null);
  const row={state:'failed',scheduled_for:scheduledSlot('amfi_nfo',now),attempts:1,retry_at:retryTime(1,now)};
  assert.equal(dueAttempt('amfi_nfo',row,now),null);
  assert.equal(dueAttempt('amfi_nfo',row,row.retry_at!)?.attempt,2);
});
test('fixture feature flags require isolated database and explicit opt-in',() => {
  const base={...process.env,AMFI_NFO_SYNC_ENABLED:'true',AMFI_NFO_SOURCE_MODE:'fixture',AMFI_NFO_ALLOW_LOCAL_FIXTURES:'false'};
  assert.throws(() => readConfig(base),/isolated local/);
  assert.throws(() => readConfig({...base,AMFI_NFO_ALLOW_LOCAL_FIXTURES:'true',PGHOST:'remote.example.com'}),/isolated local/);
  assert.throws(() => readConfig({...base,AMFI_NFO_SYNC_ENABLED:'false',INTERNAL_SCHEDULER_JOBS:'unrecognized'}),/INTERNAL_SCHEDULER_JOBS/);
  assert.equal(readConfig({...base,AMFI_NFO_SYNC_ENABLED:'false'}).nfo.enabled,false);
});

test('isolated NFO scheduler dispatches real Python worker, persists restart, monitors and retries without unrelated jobs',
  {skip:process.env.NFO_TEST_DATABASE!=='sif_nfo_test'},async () => {
  const scope=`nfo-test-${randomUUID()}`;
  const config=readConfig({...process.env,INTERNAL_SCHEDULERS_ENABLED:'true',INTERNAL_SCHEDULER_JOBS:'amfi_nfo',
    SCHEDULER_SCOPE:scope,SCHEDULER_PGUSER:process.env.PGUSER,SCHEDULER_PGPASSWORD:process.env.PGPASSWORD});
  assert.equal(config.database.database,'sif_nfo_test');assert.equal(config.database.host,'127.0.0.1');
  const pool=createPool(config), writer=()=>createPool(config),log={info(_message:string){},error(_message:string){}};
  let now=new Date('2026-12-07T13:46:00+05:30'),calls=0;
  const execute=async (job:Parameters<typeof runWorker>[1],signal:AbortSignal) => {
    assert.equal(job,'amfi_nfo');calls++;return runWorker(config,job,signal,log);
  };
  const scheduler=new InternalScheduler(config,log,execute,writer(),()=>now);
  try {
    await scheduler.initialize();await scheduler.tick();assert.equal(calls,1);
    const row=(await pool.query('SELECT * FROM public.sif_scheduler_jobs WHERE scope=$1 AND job_id=$2',[scope,'amfi_nfo'])).rows[0];
    assert.equal(row.state,'succeeded');assert.equal(row.attempts,1);
    const registry=(await pool.query('SELECT job_id,enabled,state FROM public.sif_scheduler_jobs WHERE scope=$1',[scope])).rows;
    assert.equal(registry.length,4);assert.ok(registry.filter(r=>r.job_id!=='amfi_nfo').every(r=>!r.enabled&&r.state==='not_run'));
    const monitor=await appendNfoMonitor({jobs:[]},pool,config);assert.equal(monitor.jobs[0]?.id,'amfi_nfo');
    assert.equal(monitor.jobs[0]?.data.metrics['Last attempt status'],'SUCCEEDED');
    const restarted=new InternalScheduler(config,log,execute,writer(),()=>now);
    try {await restarted.tick();assert.equal(calls,1);} finally {await restarted.close();}
    now=new Date(now.getTime()+6*3600000);
    const failure=new InternalScheduler(config,log,async () => 124,writer(),()=>now);
    try {
      await failure.tick();const failed=(await pool.query('SELECT * FROM public.sif_scheduler_jobs WHERE scope=$1 AND job_id=$2',[scope,'amfi_nfo'])).rows[0];
      assert.equal(failed.state,'failed');assert.equal(failed.retry_at.getTime(),now.getTime()+5*60000);
      await pool.query('UPDATE public.sif_scheduler_jobs SET enabled=false WHERE scope=$1 AND job_id=$2',[scope,'amfi_nfo']);
      now=new Date(now.getTime()+6*60000);await failure.tick();
      assert.equal((await pool.query('SELECT attempts FROM public.sif_scheduler_jobs WHERE scope=$1 AND job_id=$2',[scope,'amfi_nfo'])).rows[0].attempts,1);
    } finally {await failure.close();}
    // Scope advisory lock prevents two manager instances from claiming a job.
    const lock=await pool.connect();
    try {
      await lock.query("SELECT pg_advisory_lock(hashtext('sif-internal-scheduler'),hashtext($1))",[scope]);
      await scheduler.tick();assert.equal(calls,1);
      await lock.query("SELECT pg_advisory_unlock(hashtext('sif-internal-scheduler'),hashtext($1))",[scope]);
    } finally {lock.release();}
  } finally {
    await scheduler.close();await pool.query('DELETE FROM public.sif_scheduler_jobs WHERE scope=$1',[scope]);await pool.end();
  }
});
test('disabled NFO-only scheduler starts without browser runtime and closes cleanly',
  {skip:process.env.NFO_TEST_DATABASE!=='sif_nfo_test'},async () => {
  const scope=`nfo-test-disabled-${randomUUID()}`;
  const config=readConfig({...process.env,AMFI_NFO_SYNC_ENABLED:'false',INTERNAL_SCHEDULER_JOBS:'amfi_nfo',SCHEDULER_SCOPE:scope});
  const pool=createPool(config);let checked=false;
  const scheduler=new InternalScheduler(config,{info(){},error(){}},async()=>{throw Error('Disabled job invoked');},createPool(config),()=>new Date(),async()=>{checked=true;return 1;});
  try {await scheduler.initialize();await scheduler.tick();assert.equal(checked,false);}
  finally {await scheduler.close();await pool.query('DELETE FROM public.sif_scheduler_jobs WHERE scope=$1',[scope]);await pool.end();}
});
