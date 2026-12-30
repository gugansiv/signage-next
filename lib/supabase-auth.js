// Server only. Studio issues its own revocable cookie and never forwards provider sessions.
import { fail } from './model.js';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const unavailable = () => fail('Account service unavailable. Please try again later.', 503);
const invalid = () => fail('Incorrect sign-in details or unverified email.', 401);
const expired = () => fail('Invalid or expired link. Request a new email.', 400);

function settings() {
  const env = process.env;
  if (env.SUPABASE_AUTH_ENABLED !== '1') return null;
  const url = env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const publicKey = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  const secretKey = env.SUPABASE_SECRET_KEY?.trim();
  const origin = (env.STUDIO_AUTH_ORIGIN || 'https://studio.bonappetitcafe.co.uk').trim().replace(/\/$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) ||
      !/^https:\/\/[a-z0-9.-]+$/.test(origin) || !publicKey || !secretKey ||
      publicKey === secretKey || publicKey.startsWith('sb_secret_')) return null;
  return { url, publicKey, secretKey, origin };
}

export const configured = () => Boolean(settings());

function emailAddress(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter a valid email address.');
  return email;
}

function newPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256)
    fail('Use a password of 12–256 characters.');
  return password;
}

function identity(user, confirmed = true) {
  if (typeof user?.id !== 'string' || !uuid.test(user.id) || !user.email) unavailable();
  if (confirmed && !user.email_confirmed_at) invalid();
  return { id: user.id, email: emailAddress(user.email) };
}

// A client-supplied Origin never determines where account links are sent.
async function request(path, body, { method = 'POST', admin = false, token, redirect } = {}) {
  const config = settings();
  if (!config) unavailable();
  const url = new URL(config.url + '/auth/v1/' + path);
  if (redirect) url.searchParams.set('redirect_to', config.origin + redirect);
  const key = admin ? config.secretKey : config.publicKey;
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  else if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key; // legacy JWT keys
  let response;
  try {
    response = await fetch(url, {
      method, headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(12000),
    });
  } catch { unavailable(); }

  if (response.status === 429) fail('Too many requests. Please try again later.', 429);
  if (!response.ok) {
    if (response.status >= 500 || response.status < 400) unavailable();
    if (path.startsWith('token?')) invalid();
    if (path === 'verify') expired();
    if (path === 'recover' && [400, 404, 422].includes(response.status)) return;
    if (path === 'invite' || path === 'signup') {
      if ([401, 403].includes(response.status)) unavailable();
      fail('Unable to register this address. Try signing in or resetting your password.', 409);
    }
    if (method === 'DELETE' && response.status === 404) return;
    if (body?.password && [400, 422].includes(response.status))
      fail('Password rejected. Choose a different password.');
    unavailable();
  }
  if (response.status === 204 || path === 'recover' || method === 'DELETE' || path.startsWith('logout?')) return;
  try { return await response.json(); } catch { unavailable(); }
}

async function release(token) {
  // Only close the provider session created for this operation, never another device.
  if (token) await request('logout?scope=local', undefined, { token }).catch(() => {});
}

export async function signIn(email, password) {
  if (typeof password !== 'string' || !password || password.length > 256) invalid();
  email = emailAddress(email);
  const session = await request('token?grant_type=password', { email, password });
  if (!session?.access_token) invalid();
  try {
    const user = identity(session.user);
    if (user.email !== email) invalid();
    return user;
  } finally { await release(session.access_token); }
}

export async function signUp(email, password, origin) {
  email = emailAddress(email);
  const user = await request('signup', { email, password: newPassword(password) }, { redirect: '/' });
  if (user?.access_token || user?.email_confirmed_at || user?.confirmed_at || user?.user) {
    await release(user?.access_token);
    fail('Email confirmation must be enabled before registration.', 503);
  }
  // Supabase can mask duplicate registrations with a synthetic user lacking identities.
  if (!Array.isArray(user?.identities) || !user.identities.some(i => i.provider === 'email'))
    fail('Unable to register this address. Try signing in or resetting your password.', 409);
  const result = identity(user, false);
  if (result.email !== email) unavailable();
  return result;
}

export async function invite(email, origin) {
  email = emailAddress(email);
  const user = await request('invite', { email }, { admin: true, redirect: '/#auth-recovery' });
  const result = identity(user, false);
  if (result.email !== email || user.email_confirmed_at) fail('Unable to invite this account.', 409);
  return result;
}

export async function recover(email, origin) {
  await request('recover', { email: emailAddress(email) }, { redirect: '/#auth-recovery' });
}

export async function resetPassword(tokenHash, password, type = 'recovery', beforeUpdate) {
  newPassword(password);
  if (!['invite', 'recovery'].includes(type) || typeof tokenHash !== 'string' ||
      !/^[a-zA-Z0-9_-]{24,256}$/.test(tokenHash)) expired();
  const session = await request('verify', { type, token_hash: tokenHash });
  if (!session?.access_token) expired();
  try {
    const user = identity(session.user);
    if (beforeUpdate) await beforeUpdate(user);
    // An OTP can only change the password of its own verified Supabase subject.
    const updated = identity(await request('user', { password }, { method: 'PUT', token: session.access_token }));
    if (updated.id !== user.id || updated.email !== user.email) unavailable();
    return updated;
  } finally { await release(session.access_token); }
}

async function manage(id, body, method = 'PUT') {
  if (typeof id !== 'string' || !uuid.test(id)) fail('Invalid account ID.');
  const result = await request('admin/users/' + id, body, { admin: true, method });
  if (method !== 'DELETE' && result?.id !== id) unavailable();
}

export async function disableUser(id, disabled) {
  if (typeof disabled !== 'boolean') fail('Specify whether to disable this account.');
  await manage(id, { ban_duration: disabled ? '876000h' : 'none' });
}

export const changePassword = (id, password) => manage(id, { password: newPassword(password) });
export const removeUser = id => manage(id, { should_soft_delete: false }, 'DELETE');
