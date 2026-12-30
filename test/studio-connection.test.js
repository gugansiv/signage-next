import {test} from 'node:test';
import assert from 'node:assert/strict';
import {studioConnection} from '../lib/studio-connection.js';
test('pooler secrets support raw delimiters, quoted URLs and already escaped passwords',()=>{
  const raw = 'example#@?/:%';
  const session = studioConnection({STUDIO_DB_PASSWORD:raw,DATABASE_URL:'postgres://other'});
  assert.equal(new URL(session).port,'5432');
  const result = session.replace(':5432/postgres',':6543/postgres');
  assert.equal(new URL(result).hostname,'aws-1-eu-west-1.pooler.supabase.com');
  assert.equal(decodeURIComponent(new URL(result).password), raw);
  assert.equal(studioConnection({DATABASE_URL:result}),result);
  assert.equal(studioConnection({DATABASE_URL:'DATABASE_URL="'+result.replace(encodeURIComponent(raw),raw)+'"'}),result);
  assert.equal(studioConnection({DATABASE_URL:'broken'}),'broken');
  assert.equal(studioConnection({}), '');
});
