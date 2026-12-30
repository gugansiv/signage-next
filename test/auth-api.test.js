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
  assert.equal((await call('logout',{})).status,200);
  assert.equal((await call('me')).status,401);
});
