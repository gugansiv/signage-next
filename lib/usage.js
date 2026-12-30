import { query } from './database.js';
export async function recordUsage(metric) {
  try {
    await query(
      "INSERT INTO signage_usage(bucket,metric,total) VALUES(date_trunc('hour',now()),$1,1) ON CONFLICT(bucket,metric) DO UPDATE SET total=signage_usage.total+1",
      [metric]
    );
  } catch {
    console.error('Usage counter unavailable');
  }
}
export function classify(used, limit) {
  const percent = limit > 0 ? (100 * used) / limit : 0;
  return {
    used,
    limit,
    percentUsed: percent,
    level: percent >= 95 ? 'critical' : percent >= 85 ? 'high' : percent >= 70 ? 'warning' : 'normal',
  };
}
export async function usageSummary(run = query) {
  const rows = (
    await run(
      "SELECT metric,sum(total)::text AS total FROM signage_usage WHERE bucket>=now()-interval '30 days' GROUP BY metric"
    )
  ).rows;
  const totals = Object.fromEntries(rows.map((r) => [r.metric, Number(r.total)]));
  const metric = (name, key, limit) => ({
    name,
    unit: 'operations',
    ...classify(totals[key] || 0, limit),
  });
  return {
    plan: 'Application counters',
    period: { to: new Date().toISOString() },
    allowances: [
      metric(
        'Media reads requested by this server',
        'r2.guard.b',
        7500000
      ),
      metric(
        'Media writes and listings requested by this server',
        'r2.guard.a',
        750000
      ),
    ],
    totals,
    note: 'These counters cover R2 operation reservations in this development project. They are not a billing total. Direct media downloads, uploads and other projects require the provider usage dashboard.',
  };
}
