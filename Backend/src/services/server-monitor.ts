import type pg from 'pg';
import { z } from 'zod';
import { boundedCheck, checkFreshness, readNavMonitorData, type JobMonitor, type MonitorData } from './pipeline-monitor.js';
import type { AppConfig } from '../config/env.js';
import { scheduledSlot } from './scheduler-clock.js';

const dataSchema = z.object({
  lastCheckedAt: z.string().nullable(), freshness: z.enum(['fresh','stale','unknown']), summary: z.string(),
  metrics: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  issues: z.array(z.object({ name: z.string(), message: z.string() })),
});
interface ServerJobRow {
  job_id: string; enabled: boolean; state: string; started_at: Date | null;
  next_run_at: Date; last_exit_code: number | null; error_message: string | null;
  heartbeat_at: Date; data_snapshot: unknown;
}
function noData(message: string): MonitorData {
  return { lastCheckedAt: null, freshness: 'unknown', summary: message, metrics: {}, issues: [] };
}

export function serverJob(row: ServerJobRow | undefined, id: string, now = new Date()): JobMonitor {
  const snapshot = dataSchema.safeParse(row?.data_snapshot);
  const data = snapshot.success ? snapshot.data : noData('This server job has not completed a data check yet.');
  data.freshness = checkFreshness(data.lastCheckedAt, id === 'nav' ? 180 : id === 'amfi_nfo' ? 7 * 60 : 26 * 60, now);
  const heartbeat = row?.heartbeat_at.toISOString() ?? null;
  const awake = heartbeat !== null && checkFreshness(heartbeat, 2, now) === 'fresh';
  data.metrics = { ...data.metrics, 'Runs on': 'Render backend', 'Scheduler heartbeat': heartbeat };
  const pending = row && row.next_run_at.getTime() < now.getTime() - 2000
    && ['succeeded', 'not_run'].includes(row.state);
  const state: JobMonitor['state'] = !row ? 'unavailable' : !row.enabled ? 'disabled'
    : !awake ? 'unavailable' : row.state === 'interrupted' ? 'failed'
      : pending ? 'queued'
      : ['running','succeeded','failed','not_run'].includes(row.state) ? row.state as JobMonitor['state'] : 'unavailable';
  const error = !row ? 'The internal scheduler has not registered this job.'
    : !awake ? 'The server scheduler heartbeat is overdue. The backend may be restarting or asleep.'
      : row.error_message;
  if (!awake) data.issues.push({ name: 'Scheduler heartbeat', message: error! });
  return { id, name: id === 'amfi_nfo' ? 'AMFI NFO Scheduler' : id === 'factsheets' ? 'Factsheet Monitor' : id === 'benchmarks' ? 'Benchmark Scheduler' : 'NAV Scheduler', state,
    schedule: id === 'amfi_nfo' ? '01:45, 07:45, 13:45, 19:45 IST' : id === 'factsheets' ? 'Daily at 11:01:59 IST' : id === 'benchmarks' ? 'Daily at 21:30 IST' : 'Every 2 hours (IST)',
    lastRunAt: row?.started_at?.toISOString() ?? null, nextRunAt: row?.next_run_at.toISOString() ?? null,
    lastExitCode: row?.last_exit_code ?? null, taskError: error ?? null, data };
}

// Shared by internal scheduling and the Windows-task monitor. A failed last
// attempt and the last complete publication are intentionally reported separately.
export async function appendNfoMonitor<T extends { jobs: JobMonitor[] }>(base: T, pool: pg.Pool, config: AppConfig): Promise<T> {
  const source = config.nfo.mode === 'fixture' ? 'LOCAL_NFO_FIXTURE' : 'AMFI_SIF_NFO';
  let job: JobMonitor = {
    id:'amfi_nfo',name:'AMFI NFO Scheduler',state:config.nfo.enabled ? 'unavailable' : 'disabled',
    schedule:'01:45, 07:45, 13:45, 19:45 IST',lastRunAt:null,nextRunAt:null,lastExitCode:null,taskError:null,
    data:{lastCheckedAt:null,freshness:'unknown',summary:'No complete NFO snapshot has been published.',
      metrics:{'Source mode':config.nfo.mode,'Enabled':String(config.nfo.enabled),'Runs on': 'Existing research backend'},issues:[]},
  };
  try {
    const [state, attempts] = await Promise.all([
      boundedCheck(pool.query<ServerJobRow>('SELECT * FROM public.sif_scheduler_jobs WHERE scope=$1 AND job_id=$2',[config.scheduler.scope,'amfi_nfo'])),
      boundedCheck(pool.query(`SELECT (SELECT row_to_json(r) FROM (SELECT status,started_at,finished_at,
        fetched_count,inserted_count,updated_count,rejected_count,error_summary,metadata
        FROM public.sif_ingestion_runs WHERE source_code=$1 AND dataset='sif_nfo_offers' ORDER BY run_id DESC LIMIT 1) r) AS attempt,
        (SELECT max(finished_at) FROM public.sif_ingestion_runs WHERE source_code=$1 AND dataset='sif_nfo_offers'
          AND status='SUCCEEDED' AND metadata->>'complete'='true') AS last_success`,[source])),
    ]);
    if (config.scheduler.enabled && state.rows[0]) job = serverJob(state.rows[0],'amfi_nfo');
    const row = attempts.rows[0], attempt = row?.attempt;
    const lastSuccess = row?.last_success instanceof Date ? row.last_success.toISOString() : null;
    const safeError = typeof attempt?.error_summary==='string' && /^[A-Z_]{1,100}$/.test(attempt.error_summary) ? attempt.error_summary : null;
    job.state = !config.nfo.enabled ? 'disabled' : config.scheduler.enabled ? job.state : attempt?.status==='RUNNING' ? 'running' : 'unavailable';
    job.lastRunAt = attempt?.started_at ?? null;
    job.nextRunAt = config.nfo.enabled && config.scheduler.enabled && config.scheduler.jobs.includes('amfi_nfo')
      ? job.nextRunAt ?? scheduledSlot('amfi_nfo',new Date(),true).toISOString() : null;
    job.data = { lastCheckedAt:lastSuccess, freshness:checkFreshness(lastSuccess,7*60,new Date()),
      summary:config.nfo.mode==='fixture' ? 'Local Test Data — Not Actual Fund Information'
        : lastSuccess ? 'Complete AMFI public NFO snapshot published.' : 'Waiting for a verified complete AMFI snapshot.',
      metrics:{'Source mode':config.nfo.mode,'Enabled':String(config.nfo.enabled),'Last attempt status':attempt?.status ?? 'not_run',
        'Last complete success':lastSuccess,'Last attempt':attempt?.started_at ?? null,
        'Duration ms':attempt?.metadata?.duration_ms ?? null,'Fetched':attempt?.fetched_count ?? 0,
        'Inserted':attempt?.inserted_count ?? 0,'Updated':attempt?.updated_count ?? 0,
        'Unchanged':attempt?.metadata?.unchanged ?? 0,'Unlisted':attempt?.metadata?.unlisted ?? 0,
        'Rejected':attempt?.rejected_count ?? 0,'Last safe error':safeError,
        'Execution':config.scheduler.enabled ? 'Existing internal scheduler' : 'Manual worker only; internal scheduler disabled'},
      issues:safeError ? [{name:'Last attempt',message:safeError}] : [] };
  } catch {
    job.taskError = 'NFO audit status is unavailable.';
    job.data.issues.push({name:'Database',message:job.taskError});
  }
  return {...base,jobs:[...base.jobs.filter(item => item.id!=='amfi_nfo'),job]};
}

export async function getServerMonitor(pool: pg.Pool, freshnessMaxMinutes: number, scope = 'render') {
  const [jobsResult, navResult] = await Promise.allSettled([
    boundedCheck(pool.query<ServerJobRow>('SELECT * FROM public.sif_scheduler_jobs WHERE scope=$1 ORDER BY job_id', [scope])),
    boundedCheck(readNavMonitorData(pool, freshnessMaxMinutes)),
  ]);
  const rows = jobsResult.status === 'fulfilled' ? jobsResult.value.rows : [];
  const now = new Date();
  const jobs = ['factsheets','nav','benchmarks'].map((id) => serverJob(rows.find((row) => row.job_id === id), id, now));
  if (jobsResult.status === 'rejected') {
    for (const job of jobs) job.taskError = 'Scheduler status could not be read from the database.';
  }
  const navJob = jobs[1]!;
  const hostMetrics = navJob.data.metrics;
  const heartbeatIssues = navJob.data.issues;
  navJob.data = navResult.status === 'fulfilled' ? navResult.value
    : noData('NAV database check is unavailable.');
  navJob.data.metrics = { ...navJob.data.metrics, ...hostMetrics };
  navJob.data.issues.push(...heartbeatIssues);
  return { checkedAt: now.toISOString(), timezone: 'Asia/Kolkata',
    backend: { status: 'online', database: jobsResult.status === 'fulfilled' && navResult.status === 'fulfilled'
      ? 'connected' : 'unavailable' }, jobs };
}
