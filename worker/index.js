import handler from '../api/[route].js';
import kiosk from '../api/kiosk.js';
import { withRequestDatabase } from '../lib/database.js';
import { dispatch } from './http.js';

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/api' || path.startsWith('/api/')) {
      return withRequestDatabase(context, () => dispatch(request, env, handler, kiosk));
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
