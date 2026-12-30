// The password-only binding is scoped to this Studio's verified pooler.
const user = 'postgres.vomqnffhrexlglszhfhg';
const endpoint = '@aws-1-eu-west-1.pooler.supabase.com:6543/postgres';
const uri = password => 'postgresql://' + user + ':' + encodeURIComponent(password) + endpoint;

export function studioConnection(env) {
  if (env.STUDIO_DB_PASSWORD) return uri(env.STUDIO_DB_PASSWORD).replace(':6543/postgres', ':5432/postgres');
  const value = (env.DATABASE_URL || '').trim().replace(/^DATABASE_URL\s*=\s*/i, '')
    .replace(/^(['"])(.*)\1$/, '$2').trim();
  const match = /^postgres(?:ql)?:\/\/([^:]+):(.+)$/i.exec(value);
  if (!match || match[1] !== user || !match[2].endsWith(endpoint)) return value;
  const password = match[2].slice(0, -endpoint.length);
  try { return uri(decodeURIComponent(password)); }
  catch { return uri(password); }
}
