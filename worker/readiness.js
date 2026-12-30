// Report fixed categories only. Never send driver text or connection details.
export function failureType(e) {
  const error = [e?.code, e?.message, e?.cause?.code, e?.cause?.message].join(' ');
  if (/28P01|28000|password authentication|wrong password|SASL|SCRAM/i.test(error)) return 'authentication';
  if (/tenant or user|tenant not found/i.test(error)) return 'pooler-account';
  if (/certificate|TLS|SSL|CERT_|self.signed/i.test(error)) return 'tls';
  if (/ENOTFOUND|EAI_AGAIN|DNS|resolve host/i.test(error)) return 'hostname';
  if (/timeout|timed out|ETIMEDOUT/i.test(error)) return 'timeout';
  if (/42P01|42703|42501|permission denied/i.test(error)) return 'schema-or-grants';
  if (/invalid url|invalid port|URI malformed/i.test(error)) return 'connection-string';
  if (/not a constructor|not a function|cannot find module/i.test(error)) return 'driver';
  if (/ECONNRESET|reset by peer/i.test(error)) return 'reset';
  if (/ECONNREFUSED/i.test(error)) return 'refused';
  if (/connection terminated|CONNECTION_CLOSED|CONNECTION_ENDED/i.test(error)) return 'disconnected';
  if (/closed socket|socket closed/i.test(error)) return 'socket-closed';
  if (/prohibited|not allowed|blocked/i.test(error)) return 'restricted';
  if (/ECONN|socket|connection terminated|connect failed/i.test(error)) return 'network';
  if (/not implemented|not supported|unsupported/i.test(error)) return 'runtime';
  return 'unavailable';
}

export async function checkDatabase(uri, query, managed = false) {
  if (managed) {
    try {
      await query('SELECT pathname, metric FROM public.signage_records CROSS JOIN public.signage_usage LIMIT 0');
      return 'ready';
    } catch (e) { return failureType(e); }
  }
  if (!uri) return 'unconfigured';
  if (/\[YOUR[-_ ]PASSWORD\]|%5BYOUR-PASSWORD%5D/i.test(uri)) return 'password-placeholder';
  let parsed;
  try { parsed = new URL(uri); } catch { return 'connection-string'; }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname ||
    !parsed.username || !parsed.password || parsed.hash) return 'connection-string';
  try {
    await query('SELECT pathname, metric FROM public.signage_records CROSS JOIN public.signage_usage LIMIT 0');
    return 'ready';
  } catch (e) { return /^db\..+\.supabase\.co$/.test(parsed.hostname) && ['hostname','network','timeout'].includes(failureType(e)) ? 'use-pooler' : failureType(e); }
}
