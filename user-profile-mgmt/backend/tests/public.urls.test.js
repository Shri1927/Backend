import { describe, expect, it, vi } from 'vitest';
import { publicUrls } from '../src/config/publicUrls.js';
import { getSifOperations } from '../src/modules/superAdmin/sifOperations.service.js';

describe('VPS public base URL configuration', () => {
  it('derives admin and identity URLs from one normalized HTTPS origin', () => {
    expect(publicUrls('https://api.example.com:443/')).toEqual({
      PUBLIC_BASE_URL: 'https://api.example.com', ADMIN_ORIGIN: 'https://api.example.com',
      PUBLIC_API_URL: 'https://api.example.com/api/v1',
    });
  });
  it.each(['http://api.example.com', 'https://localhost:4000', 'https://user:secret@api.example.com',
    'https://api.example.com/api', 'https://api.example.com?token=x', 'https://api.example.com/#x'])('rejects unsafe public URL %s', (url) => {
    expect(() => publicUrls(url)).toThrow(/PUBLIC_BASE_URL/);
  });
  it('allows only the explicit private Compose bridge to bypass public HTTPS', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('', { status: 401 }));
    const config = { NODE_ENV: 'production', SIF_API_BASE_URL: 'http://research:10000',
      SIF_MONITOR_API_KEY: 'test-only-monitor-key', SIF_ALLOW_INTERNAL_HTTP: true };
    expect((await getSifOperations({ config, fetchImpl })).status).toBe('unauthorized');
    expect(fetchImpl).toHaveBeenCalledOnce();
    for (const override of [{ SIF_ALLOW_INTERNAL_HTTP: false }, { SIF_API_BASE_URL: 'http://example.com:10000' },
      { SIF_API_BASE_URL: 'http://research:9999' }, { SIF_API_BASE_URL: 'http://research:10000/other' }]) {
      fetchImpl.mockClear();
      expect((await getSifOperations({ config: { ...config, ...override }, fetchImpl })).status).toBe('configuration_required');
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });
});
