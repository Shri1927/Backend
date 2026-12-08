import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { listNfos,nfoDetails,parseNfoQuery,validNfoId } from '../services/nfos.js';
import { apiError } from '../utils/http.js';

export function registerNfoRoutes(app: FastifyInstance, pool: pg.Pool, includeFixtures=false) {
  app.get<{Querystring:Record<string,unknown>}>('/api/nfos',async (request,reply) => {
    const query = parseNfoQuery(request.query);
    if (!query) return apiError(reply,400,'INVALID_QUERY','NFO filters or pagination are invalid');
    try { return await listNfos(pool,query,includeFixtures); }
    catch { app.log.error('NFO listing query failed'); return apiError(reply,503,'NFOS_UNAVAILABLE','New fund offers are temporarily unavailable'); }
  });
  app.get<{Params:{id:string}}>('/api/nfos/:id',async (request,reply) => {
    if (!validNfoId(request.params.id)) return apiError(reply,400,'INVALID_NFO_ID','NFO ID must be a positive bigint');
    try { return await nfoDetails(pool,request.params.id,includeFixtures) ?? apiError(reply,404,'NFO_NOT_FOUND','New fund offer was not found'); }
    catch { app.log.error('NFO detail query failed'); return apiError(reply,503,'NFOS_UNAVAILABLE','New fund offers are temporarily unavailable'); }
  });
}
