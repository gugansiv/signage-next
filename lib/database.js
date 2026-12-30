import { studioConnection } from './studio-connection.js';
import { AsyncLocalStorage } from 'node:async_hooks';
const scope = new AsyncLocalStorage();

// A Worker cannot reuse a database socket owned by another request.
export async function withRequestDatabase(context, fn) {
  const state = {};
  return scope.run(state, async () => {
    try { return await fn(); }
    finally { if (state.pool) context.waitUntil(state.pool.end()); }
  });
}
import pg from 'pg';
let pool;
export function database() {
  if (!process.env.DATABASE_URL && !(scope.getStore() && process.env.STUDIO_DB_PASSWORD))
    throw new Error('DATABASE_URL is required. Operational storage has no Blob fallback.');
  const state = scope.getStore();
  if (state) {
    state.pool ??= new pg.Pool({
      connectionString: studioConnection(process.env),
      ssl: { rejectUnauthorized: true },
      max: 2, connectionTimeoutMillis: 6000, query_timeout: 12000
    });
    return state.pool;
  }
  pool ??= new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: 3,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
    application_name: 'ligera-next',
  });
  return pool;
}
export const query = (...args) => database().query(...args);
export async function closeDatabase() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
