/** Shared public HTTPS origin; internal service URLs never become browser URLs. */
export function publicUrls(raw) {
  const text = String(raw).trim();
  if (!text || /[\s?#]/.test(text)) throw new Error('PUBLIC_BASE_URL must be an HTTPS origin');
  let url;
  try { url = new URL(text); } catch { throw new Error('PUBLIC_BASE_URL must be an HTTPS origin'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' ||
      ['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(url.hostname) ||
      url.hostname.endsWith('.localhost')) {
    throw new Error('PUBLIC_BASE_URL must be a public HTTPS origin without an API path');
  }
  return { PUBLIC_BASE_URL: url.origin, ADMIN_ORIGIN: url.origin, PUBLIC_API_URL: `${url.origin}/api/v1` };
}

export function isPrivateResearchBridge(origin, config) {
  return config.SIF_ALLOW_INTERNAL_HTTP === true && origin.origin === 'http://research:10000';
}
