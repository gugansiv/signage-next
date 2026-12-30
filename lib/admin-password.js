import {configured,signIn} from './supabase-auth.js';
import { randomBytes, createHash } from 'node:crypto';
import { RecordError, RecordPreconditionFailedError, get, head, put } from './storage.js';
import { admin, checkPassword, session, sessionIdentity } from './auth.js';
import { passwordKey } from './password.js';
import { fail } from './model.js';

// The café and Ligera deployments share a store. Keep this credential outside
// business workspaces and scope it to the Ligera Synergy project.
const path = 'security/ligera-synergy-signage/platform-admin.json';
export const identity = (record) => (record ? 'admin_' + record.version : 'admin');

export async function load(read) {
  const blob = await read(path, { access: 'private', useCache: false });
  if (!blob) return null;
  const data = await new Response(blob.stream).json();
  if (
    typeof data?.hash !== 'string' ||
    !/^[0-9a-f]{32}:[0-9a-f]{64}$/.test(data.hash) ||
    typeof data.version !== 'string' ||
    !/^[0-9a-f]{32}$/.test(data.version)
  )
    fail('Cannot verify administrator credentials.', 503);
  return { hash: data.hash, version: data.version };
}

export async function administratorLogin(password, code, read = get) {
  const record = await load(read);
  if (!(await checkPassword(password, record?.hash)))
    fail('Incorrect sign-in details.', 401);
  return session(Date.now(), identity(record));
}

export async function currentAdministrator(req, read = get) {
  const role = sessionIdentity(req);
  if (!role.startsWith('admin')) fail('Platform administrator access required.', 403);
  if(adminSubject()){
    if(role!==await providerRole(read))fail('Sign in again.',401);
    return null;
  }
  const record = await load(read);
  if (role !== identity(record)) fail('Administrator password changed. Sign in again.', 401);
  return record;
}

export async function changeAdministratorPassword(req, store = { get, head, put }) {
  if (admin(req) !== 'admin') fail('Platform administrator access required.', 403);
  if(adminSubject())fail('Use email recovery to change the administrator password.',409);
  const { currentPassword, newPassword, confirmPassword, code } = req.body;
  if (typeof newPassword !== 'string' || newPassword.trim().length < 15 || newPassword.length > 256)
    fail('Choose a password of 15 to 256 characters.');
  if (newPassword !== confirmPassword) fail('The new passwords do not match.');
  if (newPassword === currentPassword) fail('Choose a different password.');
  const record = await currentAdministrator(req, store.get);
  if (!(await checkPassword(currentPassword, record?.hash)))
    fail('Check your current password.', 403);

  const salt = randomBytes(16).toString('hex');
  const hash = salt + ':' + (await passwordKey(newPassword, salt)).toString('hex');
  const version = randomBytes(16).toString('hex');
  // Private GET may return a weak ETag. Obtain the write tag and ensure
  // the snapshot has not changed while the new password was derived.
  let writeTag;
  if (record) {
    writeTag = (await store.head(path)).etag;
    if (!writeTag) fail('Cannot verify the saved password version.', 503);
    if ((await load(store.get))?.version !== record.version)
      fail('Password changed in another session. Sign in again.', 409);
  }
  try {
    await store.put(path, JSON.stringify({ hash, version }), {
      access: 'private',
      contentType: 'application/json',
      addRandomSuffix: false,
      allowOverwrite: !!record,
      ...(record ? { ifMatch: writeTag } : {}),
    });
  } catch (error) {
    if (
      error instanceof RecordPreconditionFailedError ||
      (error instanceof RecordError && /already exists/i.test(error.message))
    )
      fail('Password changed in another session. Sign in again.', 409);
    throw error;
  }
  return { changed: true };
}

const authVersionPath='security/ligera-synergy-signage/auth-version.txt';
export function adminSubject(){
  if(process.env.SUPABASE_AUTH_ENABLED!=='1')return undefined;
  const id=process.env.SUPABASE_ADMIN_ID?.trim().toLowerCase();
  if(id && (!configured() || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))
    fail('Administrator authentication needs configuration.',503);
  return id;
}
async function providerRole(read=get){
  const record=await read(authVersionPath,{access:'private',useCache:false});
  const version=record?await new Response(record.stream).text():'initial';
  return 'admin_'+createHash('sha256').update(adminSubject()+':'+version).digest('hex').slice(0,32);
}
export async function providerAdminLogin(email,password){
  const role=await providerRole();
  const identity=await signIn(email,password);
  if(identity.id!==adminSubject())fail('Incorrect sign-in details.',401);
  return session(Date.now(),role);
}
export async function revokeProviderAdmin(){
  await put(authVersionPath,randomBytes(16).toString('hex'),{access:'private',allowOverwrite:true});
}
