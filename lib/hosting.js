import { list } from './storage.js';
import { usageSummary } from './usage.js';
import { admin } from './auth.js';
import { fail } from './model.js';

let cached;
async function inventory() {
  const { r2Config } = await import('./r2-media.js');
  if (!r2Config()) return {status:'Not connected'};
  const { inventory: count } = await import('./r2-budget.js');
  const bytes=await count();
  return {status:bytes>=4000000000?'Near 5 GB limit':'Connected',bytes};
}
async function provider() {
  const response = await fetch('https://www.cloudflarestatus.com/api/v2/summary.json', {
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw Error('Status feed unavailable');
  const data = await response.json();
  return {
    status: data.status.description,
    updated: data.page.updated_at,
    components: data.components
      .filter((c) => !c.group_id || c.status !== 'operational')
      .map((c) => ({ name: c.name, status: c.status })),
    incidents: [...data.incidents, ...data.scheduled_maintenances].map((i) => ({
      name: i.name,
      status: i.status,
      time: i.scheduled_for || i.started_at || i.created_at,
    })),
  };
}
export async function hosting(req) {
  if (admin(req) !== 'admin') fail('Platform administrator access required.', 403);
  if (req.method !== 'GET') fail('Use GET.', 405);
  if (cached && Date.now() - cached.checked < 300000) return cached;
  const safe = (promise) => promise.catch(() => ({ status: 'Unavailable' }));
  const [privateStore, mediaStore, network] = await Promise.all([
    safe(import('./database.js').then(async ({query})=>{await query('SELECT pathname FROM signage_records LIMIT 0');return {status:'Connected'};})),
    safe(inventory()),
    safe(provider()),
  ]);
  const billing = await usageSummary();
  cached = { checked: Date.now(), billing, privateStore, mediaStore, network };
  return cached;
}
