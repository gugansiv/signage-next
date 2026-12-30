import { test } from 'node:test';
import assert from 'node:assert/strict';
import { database, withRequestDatabase } from '../lib/database.js';
import { dispatch } from '../worker/http.js';

test('request-scoped Hyperdrive works without legacy secrets and releases the pool', async () => {
  const binding = {connectionString: 'postgres://app:test@localhost:5432/test'};
  const cleanup = [];
  const context = { waitUntil(p) { cleanup.push(p); } };
  let first;
  await withRequestDatabase(context, async () => {
    first = database();
    assert.equal(first.options.connectionString, binding.connectionString);
    assert.equal(first, database());
    const result = await dispatch(new Request('https://studio.example/api/feed'),
      {HYPERDRIVE:binding, SIGNAGE_SECRET:'example'}, (_,res)=>res.status(204).end());
    assert.equal(result.status,204);
  },binding);
  await withRequestDatabase(context, async () => assert.notEqual(first,database()),binding);
  assert.equal(cleanup.length,2);
  await Promise.all(cleanup);
});
