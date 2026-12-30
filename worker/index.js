import { studioConnection } from '../lib/studio-connection.js';
import handler from '../api/[route].js';
import kiosk from '../api/kiosk.js';
import { checkDatabase } from './readiness.js';
let cached;
import { query, withRequestDatabase } from '../lib/database.js';
import { dispatch } from './http.js';

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    const path = url.pathname;
    const binding = env.STUDIO_POSTGRES || (env.HYPERDRIVE?.connectionString ? env.HYPERDRIVE : undefined);
    if (path === '/api' || path.startsWith('/api/')) {
      if (path === '/api/health' && request.method === 'GET') {
        return withRequestDatabase(context, async () => {
          const response = await dispatch(request, env, handler, kiosk);
          if (!response.ok) return response;
          if (!cached || cached.until <= Date.now()) {
            cached = { status: await checkDatabase(binding ? null : studioConnection(env), query, Boolean(binding)), until: Date.now() + 60000 };
          }
          return Response.json({ ...await response.json(), databaseTransport: binding ? "hyperdrive" : "direct", databaseConfigured: cached.status !== "unconfigured", sessionConfigured: Boolean(env.SIGNAGE_SECRET || env.BLOB_READ_WRITE_TOKEN), adminBootstrapConfigured: Boolean(env.SIGNAGE_ADMIN_HASH || env.SIGNAGE_PASSWORD), databaseStatus: cached.status },
            { headers: { 'Cache-Control': 'no-store' } });
        }, binding);
      }
      return withRequestDatabase(context, () => dispatch(request, env, handler, kiosk), binding);
    }
    if (path === '/pair') return Response.redirect(url.origin + '/#pair', 302);
    if (path === '/tv' || path === '/media/player' || path === '/media/player/') {
      url.pathname = '/player';
      return Response.redirect(url.href, 302);
    }
    if (path === '/admin/infrastructure') url.pathname = '/';
    return env.ASSETS.fetch(new Request(url, request));
  }
};
