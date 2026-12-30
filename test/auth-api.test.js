import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {PGlite} from '@electric-sql/pglite';
import {dispatch} from '../worker/http.js';
import handler from '../api/[route].js';
import {changeAccount} from '../lib/accounts.js';
import {put} from '../lib/storage.js';

test('Studio auth API checks PostgreSQL accounts and revokes browser sessions',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(await readFile('db/001-core.sql','utf8'));
  t.mock.method(pg.Pool.prototype,'query',(sql,args)=>db.query(sql,args));
  process.env.DATABASE_URL='postgres://localhost/test';
  process.env.SIGNAGE_SECRET='a'.repeat(64);
  const users=[], credentials={username:'manager',password:'sample-Test-12345'};
  await changeAccount(users,{action:'create',...credentials});
  users[0].founder=true;
  await put('studio/accounts.json',JSON.stringify(users));
  let cookie='';
  const call=(route,body)=>dispatch(new Request('https://example.org/api/auth/'+route,{
    method:body?'POST':'GET',headers:{'x-studio-browser':'1','content-type':'application/json',cookie},
    body:JSON.stringify(body)
  }),process.env,handler);
  assert.equal((await call('login',{})).status,400);
  assert.equal((await call('login',{...credentials,password:'incorrect'})).status,401);
  const login=await call('login',credentials);
  assert.equal(login.status,200);
  assert.equal((await login.json()).token,'browser');
  cookie=login.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await call('me')).json()).administrator,false);
  assert.equal((await call('profile')).status,200);
  const {version}=await (await call('users')).json();
  const create={action:'create',version,username:'staff',password:'sample-Test-67890',permissions:['media']};
  assert.equal((await call('users',create)).status,200);
  assert.equal((await call('users',create)).status,409);
  const directory=await (await call('users')).json();
  const staff=directory.users.find(u=>u.username==='staff');
  assert.equal(staff.hash,undefined);
  assert.equal((await call('users',{action:'disable',id:staff.id,version:directory.version})).status,200);
  assert.equal((await call('login',create)).status,401);
  Object.assign(process.env,{SUPABASE_AUTH_ENABLED:'1',SUPABASE_URL:'https://example.supabase.co',
    SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',SUPABASE_SECRET_KEY:'sb_secret_test'});
  const email='staff@example.org',id='11111111-1111-4111-8111-111111111111';
  const confirmed={id,email,email_confirmed_at:new Date().toISOString()};
  const logged={user:confirmed,access_token:'test-session'};
  const nextPassword='new-user-password-123';
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const endpoint=new URL(url).pathname.split('/').pop();
    switch(endpoint){
      case 'invite':return Response.json({id,email});
      case 'verify':return Response.json(logged);
      case 'user':return Response.json(confirmed);
      case 'token':return JSON.parse(options.body).password===nextPassword?Response.json(logged):Response.json({}, {status:400});
      case 'logout':case 'recover':return new Response(null,{status:204});
      default:throw Error('Unexpected request');
    }
  });
  const update=async action=>{
    const {version}=await (await call('users')).json();
    return call('users',{action,id:staff.id,version,email});
  };
  assert.equal((await update('enable')).status,200);
  assert.equal((await update('link')).status,200);
  const pending=await call('login',create);
  assert.equal(pending.status,200);
  const oldSession=pending.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('forgot-password',{email})).status,200);
  assert.equal((await call('reset-password',{type:'invite',token_hash:'a'.repeat(48),password:nextPassword})).status,200);
  const ownerCookie=cookie;
  cookie=oldSession;
  assert.equal((await call('me')).status,401);
  assert.equal((await call('login',create)).status,401);
  const linked=await call('login',{username:email,password:nextPassword});
  assert.equal(linked.status,200);
  cookie=linked.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('users')).status,403);
  assert.equal((await (await call('profile')).json()).username,'staff');
  cookie=ownerCookie;
  const migrated=(await (await call('users')).json()).users.find(u=>u.id===staff.id);
  assert.deepEqual(migrated.permissions,['media']);
  assert.equal(migrated.authLinked,true);
  process.env.SUPABASE_ADMIN_ID='22222222-2222-4222-8222-222222222222';
  const adminLogin=()=>dispatch(new Request('https://example.org/api/admin-session',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({email,password:nextPassword})}),process.env,handler);
  assert.equal((await adminLogin()).status,401);
  assert.equal((await call('logout',{})).status,200);
  assert.equal((await call('me')).status,401);
});
