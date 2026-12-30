const failure = (status, error) => Response.json({ error }, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});

export async function dispatch(request, env, handler, kiosk) {
  const url = new URL(request.url);
  const aliases = new Map([
    ['/api/auth/login','auth-login'], ['/api/auth/me','auth-me'],
    ['/api/auth/logout','logout'], ['/api/auth/users','accounts'],
    ['/api/auth/forgot-password','auth-forgot'], ['/api/auth/reset-password','auth-reset'],
    ['/api/auth/profile','profile']
  ]);
  const route = aliases.get(url.pathname) || /^\/api\/([a-z0-9-]+)$/.exec(url.pathname)?.[1];
  if (!route) return failure(404, 'Unknown API endpoint.');
  const headers = Object.fromEntries(request.headers);
  delete headers['x-internal-rate-key'];
  const method = request.method;
  let body;
  if (method === 'POST') {
    if (headers.origin && headers.origin !== url.origin) return failure(403, 'Origin mismatch.');
    if (!/^application\/json(?:;|$)/i.test(headers['content-type'] || ''))
      return failure(415, 'Expected JSON.');
    const limit = 4500000;
    if (Number(headers['content-length']) > limit) return failure(413, 'Request too large.');
    try {
      let size = 0, json = '';
      const decoder = new TextDecoder();
      for await (const bytes of request.body) {
        size += bytes.byteLength;
        if (size > limit) return failure(413, 'Request too large.');
        json += decoder.decode(bytes, { stream: true });
      }
      body = JSON.parse(json + decoder.decode());
    } catch { return failure(400, 'Invalid JSON.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return failure(400, 'Expected a JSON object.');
  }
  if (route !== 'health' && !env.STUDIO_POSTGRES && !env.HYPERDRIVE && !env.DATABASE_URL && !env.STUDIO_DB_PASSWORD)
    return failure(503, 'Studio database connection has not been configured.');
  if (route !== 'health' && !env.SIGNAGE_SECRET)
    return failure(503, 'Studio session signing has not been configured.');
  const req = { databaseBound: Boolean(env.STUDIO_POSTGRES || env.HYPERDRIVE || env.STUDIO_DB_PASSWORD), method, body, headers, query: { ...Object.fromEntries(url.searchParams), route },
    url: url.pathname + url.search, socket: { remoteAddress: headers['cf-connecting-ip'] || 'unknown' } };
  const out = new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  let status = 200, response;
  const res = {
    get destroyed() { return request.signal.aborted; },
    status(code) { status = code; return this; },
    setHeader(name, value) {
      out.delete(name);
      for (const item of [].concat(value)) out.append(name, String(item));
      return this;
    },
    getHeader(name) { return out.get(name) ?? undefined; },
    removeHeader(name) { out.delete(name); },
    json(data) { response = Response.json(data, {status, headers: out}); return response; },
    end() { response = new Response(null, {status, headers: out}); return response; }
  };
  try {
    await (route === 'kiosk' ? kiosk : handler)(req, res);
    return response || failure(503, 'API request interrupted.');
  } catch {
    return failure(503, 'Studio API unavailable.');
  }
}
