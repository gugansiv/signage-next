import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDatabase } from '../worker/readiness.js';
test('health requires a working read and never exposes driver messages', async () => {
  const uri = 'postgresql://user:example@localhost:6543/postgres';
  assert.equal(await checkDatabase('invalid'), 'connection-string');
  assert.equal(await checkDatabase(uri.replace('example','[YOUR-PASSWORD]')), 'password-placeholder');
  assert.equal(await checkDatabase(uri, async sql => assert.match(sql,/LIMIT 0/)), 'ready');
  assert.equal(await checkDatabase(uri, async () => { throw Error('28P01 ' + uri); }), 'authentication');
  assert.equal(await checkDatabase(uri, async () => { throw Error(uri); }), 'unavailable');
});
