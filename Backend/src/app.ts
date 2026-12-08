import Fastify from 'fastify';
import { readConfig, type AppConfig } from './config/env.js';
import { createPool, verifyDatabase } from './config/database.js';
import { registerHealth } from './routes/health.js';
import { registerAdminSync } from './routes/admin-sync.js';
import { registerFundRoutes } from './routes/funds.js';
import { registerNfoRoutes } from './routes/nfos.js';
import { registerFundAllocationRoutes } from './routes/allocations.js';
import { registerRiskBandRoutes } from './routes/bands.js';
import { registerCategoryComparison } from './routes/category-comparison.js';
import { registerSchemePerformance } from './routes/scheme-performance.js';
import { registerPipelineMonitor } from './routes/pipeline-monitor.js';
import { InternalScheduler } from './services/internal-scheduler.js';
import { getServerMonitor, appendNfoMonitor } from './services/server-monitor.js';
import { getPipelineMonitor } from './services/pipeline-monitor.js';
import { registerOperations } from './routes/operations.js';
import { OperationsEvents } from './services/operations-monitor.js';

export async function buildApp(config: AppConfig = readConfig()) {
  const app = Fastify({ logger: { level: config.logLevel, redact: ['req.headers.authorization'] } });
  const pool = createPool(config);
  const events = new OperationsEvents();
  events.add('api', 'info', 'SIF research API process initialized.');
  app.addHook('onResponse', async (request, reply) => {
    events.request(request.method, request.routeOptions.url, reply.statusCode, reply.elapsedTime);
  });
  let scheduler: InternalScheduler | undefined;
  pool.on('error', () => {
    app.log.error('Idle database connection failed');
    events.add('database', 'error', 'Idle database connection failed.');
  });
  app.addHook('onClose', async () => { await scheduler?.close(); await pool.end(); });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-SIF-Release', 'render-internal-scheduler-2');
    reply.header('X-SIF-Scheduler-Mode', config.scheduler.enabled ? 'internal' : 'disabled');
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
    reply.header('Access-Control-Allow-Headers', '*');
    if (request.method === 'OPTIONS') {
      return reply.status(204).send();
    }
  });
  // Safe deployment identity: lets operators distinguish a live rollout from a
  // previous healthy instance without exposing environment values or secrets.
  app.get('/api/sync/runtime', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { success: true, data: {
      release: 'render-internal-scheduler-2',
      commit: process.env.RENDER_GIT_COMMIT?.slice(0, 40) ?? null,
      internalSchedulersEnabled: config.scheduler.enabled,
    } };
  });
  try {
    await verifyDatabase(pool, config.database.database);
    registerHealth(app, pool, config.database.database);
    registerAdminSync(app, pool, config.syncFreshnessMaxMinutes, config.adminApiKey);
    registerFundRoutes(app, pool);
    registerNfoRoutes(app, pool);
    registerFundAllocationRoutes(app, pool);
    registerRiskBandRoutes(app, pool);
    registerCategoryComparison(app, pool);
    registerSchemePerformance(app, pool, config.adminApiKey);
    if (config.scheduler.enabled) {
      scheduler = new InternalScheduler(config, {
        info(message) { app.log.info(message); events.add('scheduler', 'info', message); },
        error(message) { app.log.error(message); events.add('scheduler', 'error', message); },
      });
      await scheduler.initialize();
      app.addHook('onListen', async () => { scheduler!.start(); });
      registerPipelineMonitor(app, pool, config.syncFreshnessMaxMinutes,
        async (database, freshness) => appendNfoMonitor(await getServerMonitor(database, freshness, config.scheduler.scope), database, config));
    } else {
      registerPipelineMonitor(app, pool, config.syncFreshnessMaxMinutes,
        async (database, freshness) => appendNfoMonitor(await getPipelineMonitor(database, freshness), database, config));
    }
    registerOperations(app, pool, {
      key: config.monitorApiKey, expectedDatabase: config.database.database,
      threshold: config.syncFreshnessMaxMinutes,
      mode: config.scheduler.enabled ? 'internal' : process.platform === 'win32' ? 'windows-tasks' : 'external',
      monitor: async () => appendNfoMonitor(config.scheduler.enabled
        ? await getServerMonitor(pool, config.syncFreshnessMaxMinutes, config.scheduler.scope)
        : await getPipelineMonitor(pool, config.syncFreshnessMaxMinutes), pool, config),
      events,
    });
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
