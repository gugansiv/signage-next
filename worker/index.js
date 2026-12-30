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
    if (path === '/api' || path.startsWith('/api/')) {
      if (path === '/api/health' && request.method === 'GET') {
        return withRequestDatabase(context, async () => {
          const response = await dispatch(request, env, handler, kiosk);
          if (!response.ok) return response;
          if (!cached || cached.until <= Date.now()) {
            cached = { status: await checkDatabase(env.HYPERDRIVE?.connectionString || studioConnection(env), query), until: Date.now() + 60000 };
          }
          return Response.json({ ...await response.json(), databaseConfigured: Boolean(env.HYPERDRIVE || env.STUDIO_DB_PASSWORD || env.DATABASE_URL), databaseStatus: cached.status },
            { headers: { 'Cache-Control': 'no-store' } });
        }, env.HYPERDRIVE);
      }
      return withRequestDatabase(context, () => dispatch(request, env, handler, kiosk), env.HYPERDRIVE);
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
