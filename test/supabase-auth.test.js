import test from 'node:test';
import assert from 'node:assert/strict';
import {
  signUp, signIn, recover, invite, resetPassword, configured, disableUser, changePassword, removeUser,
} from '../lib/supabase-auth.js';

const email = 'member@example.org', password = 'Example-only!2027';
const id = 'abef0100-d4a1-4321-9900-ffeedd220000';
const tokenHash = 'a9'.repeat(32);
const subject = { id, email };
const verified = { ...subject, email_confirmed_at: '2026-01-01T00:00:00Z' };
const session = { user: verified, access_token: 'test-session', refresh_token: 'never-return' };

function setup(t, respond) {
  const vars = {
    SUPABASE_AUTH_ENABLED: '1', SUPABASE_URL: 'https://testproject.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', SUPABASE_SECRET_KEY: 'sb_secret_test',
    STUDIO_AUTH_ORIGIN: 'https://studio.example.org',
  };
  const old = { ...process.env };
  Object.assign(process.env, vars);
  t.after(() => {
    for (const key of Object.keys(vars)) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const call = { url, ...options, body: options.body && JSON.parse(options.body) };
    calls.push(call);
    if (url.pathname.endsWith('/logout')) return new Response(null, { status: 204 });
    return respond(call);
  });
  return calls;
}

test('Auth requires explicit activation and a trusted Supabase project URL', async t => {
  const calls = setup(t);
  assert.equal(configured(), true);
  process.env.SUPABASE_URL = 'https://testproject.supabase.co.attacker.example';
  assert.equal(configured(), false);
  process.env.SUPABASE_URL = 'https://testproject.supabase.co';
  delete process.env.SUPABASE_AUTH_ENABLED;
  assert.equal(configured(), false);
  await assert.rejects(signIn(email, password), { status: 503 });
  assert.equal(calls.length, 0);
});

test('password login checks verified email and drops provider session data', async t => {
  let response = session;
  const calls = setup(t, () => Response.json(response));
  assert.deepEqual(await signIn('  MEMBER@EXAMPLE.ORG ', password), subject);
  assert.equal(calls[0].url.href, 'https://testproject.supabase.co/auth/v1/token?grant_type=password');
  assert.equal(calls[0].headers.apikey, 'sb_publishable_test');
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.equal(calls[0].redirect, 'error');
  assert.equal(calls[1].url.search, '?scope=local');
  response = { ...session, user: subject };
  await assert.rejects(signIn(email, password), { status: 401 });
  response = { ...session, user: { ...verified, email: 'other@example.org' } };
  await assert.rejects(signIn(email, password), { status: 401 });
});

test('owner signup requires pending confirmation and rejects masked users', async t => {
  let response = { ...subject, identities: [{ provider: 'email' }] };
  const calls = setup(t, () => Response.json(response));
  assert.deepEqual(await signUp(email, password, 'https://forged.example'), subject);
  assert.equal(calls[0].url.searchParams.get('redirect_to'), 'https://studio.example.org/');
  response = { ...subject, identities: [] };
  await assert.rejects(signUp(email, password), { status: 409 });
  response = session;
  await assert.rejects(signUp(email, password), { status: 503 });
});

test('only invitations use secret keys, and redirects use the fixed Studio origin', async t => {
  const calls = setup(t, () => Response.json(subject));
  assert.deepEqual(await invite(email, 'https://forged.example'), subject);
  await recover(email, 'https://forged.example');
  for (const call of calls) {
    assert.equal(call.url.searchParams.get('redirect_to'), 'https://studio.example.org/#auth-recovery');
    assert.equal(call.headers.Authorization, undefined);
  }
  assert.equal(calls[0].headers.apikey, 'sb_secret_test');
  assert.equal(calls[1].headers.apikey, 'sb_publishable_test');
});

test('reset validates the owner before mutation and updates via the OTP identity only', async t => {
  const calls = setup(t, ({ url }) => Response.json(url.pathname.endsWith('/verify') ? session : verified));
  await assert.rejects(resetPassword(tokenHash, password, 'signup'), { status: 400 });
  await assert.rejects(resetPassword(tokenHash, 'short'), { status: 400 });
  assert.equal(calls.length, 0);
  await assert.rejects(resetPassword(tokenHash, password, 'recovery', async () => {
    throw Error('Disabled');
  }), /Disabled/);
  assert.deepEqual(calls.map(c => c.url.pathname), ['/auth/v1/verify', '/auth/v1/logout']);
  calls.length = 0;
  const user = await resetPassword(tokenHash, password, 'invite', async identity => {
    assert.deepEqual(identity, subject);
  });
  assert.deepEqual(user, subject);
  assert.deepEqual(calls[0].body, { type: 'invite', token_hash: tokenHash });
  assert.equal(calls[1].method, 'PUT');
  assert.equal(calls[1].url.pathname, '/auth/v1/user');
  assert.equal(calls[1].headers.Authorization, 'Bearer test-session');
  assert.deepEqual(calls[1].body, { password });
  assert.equal(calls[2].url.pathname, '/auth/v1/logout');
  assert.ok(calls.every(c => c.headers.apikey === 'sb_publishable_test'));
});

test('management operations require UUIDs and use admin credentials only', async t => {
  const calls = setup(t, () => Response.json(subject));
  await assert.rejects(disableUser('../user', true), { status: 400 });
  await disableUser(id, true);
  await disableUser(id, false);
  await changePassword(id, password);
  await removeUser(id);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(c => c.url.pathname === '/auth/v1/admin/users/' + id &&
    c.headers.apikey === 'sb_secret_test' && !c.headers.Authorization));
  assert.equal(calls[0].body.ban_duration, '876000h');
  assert.equal(calls[1].body.ban_duration, 'none');
  assert.deepEqual(calls[2].body, { password });
  assert.equal(calls[3].method, 'DELETE');
});

test('provider errors are sanitized and recovery hides unknown addresses', async t => {
  let status = 400;
  setup(t, () => Response.json({ message: 'sensitive detail' }, { status }));
  await recover(email);
  await assert.rejects(signIn(email, password), e => e.status === 401 && !e.message.includes('sensitive'));
  status = 429;
  await assert.rejects(signIn(email, password), { status: 429 });
  status = 500;
  await assert.rejects(invite(email), e => e.status === 503 && !e.message.includes('sensitive'));
});
