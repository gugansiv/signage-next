import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatch } from '../worker/http.js';
const env = {DATABASE_URL:'test', SIGNAGE_SECRET:'test'};
const call = (path, handler, options, config = env, kiosk) =>
  dispatch(new Request('https://studio.example/api/' + path, options), config, handler, kiosk);
const post = {method:'POST', headers:{'content-type':'application/json','x-vercel-forwarded-for':'fake','cf-connecting-ip':'192.0.2.1'}, body:'{"password":"test"}'};
test('API paths override query strings and preserve session cookies', async () => {
  const r = await call('admin-session?route=register', (req,res) => {
    assert.equal(req.query.route,'admin-session');
    assert.equal(req.headers['x-vercel-forwarded-for'],undefined);
    assert.equal(req.socket.remoteAddress,'192.0.2.1');
    assert.equal(req.body.password,'test');
    res.setHeader('Set-Cookie','example=test; Secure; HttpOnly');
    res.json({token:'browser'});
  }, post);
  assert.deepEqual(await r.json(), {token:'browser'});
  assert.match(r.headers.get('Set-Cookie'),/HttpOnly/);
});
test('missing configuration and malformed requests fail closed', async () => {
  assert.equal((await call('admin-session',null,post,{})).status,503);
  assert.equal((await call('admin-session',null,{...post,body:'invalid'})).status,400);
  assert.equal((await call('admin-session',null,{...post,headers:{origin:'https://other.example'}})).status,403);
  assert.equal((await call('other/path')).status,404);
});
test('health, kiosk and error responses stay in API', async () => {
  assert.equal((await call('health',(_,res)=>res.json({ok:true}),undefined,{})).status,200);
  assert.equal((await call('kiosk',null,post,env,(_,res)=>res.status(204).end())).status,204);
  assert.equal((await call('feed',(_,res)=>res.status(401).json({error:'Denied'}))).status,401);
});
