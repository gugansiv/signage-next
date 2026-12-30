import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {gateway} from '../gateway/serve.mjs';
import {withMedia,nativeURL,nativeMedia,serveMedia} from '../lib/native-media.js';
import {mediaLocation} from '../lib/r2-media.js';

test('signed player requests prefer Ubuntu and recover through R2',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-'));
  const key='media/00000000-0000-4000-8000-000000000001.mp4';
  const secret='1'.repeat(64);
  const server=gateway(dir,secret).listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const send=globalThis.fetch;
  t.after(async()=>{globalThis.fetch=send;server.close();await rm(dir,{recursive:true});});
  await mkdir(join(dir,'media'));
  assert.equal((await send(base+'/'+key)).status,403);
  let reads=0;
  const env={UBUNTU_ORIGIN:'https://origin.example',UBUNTU_MEDIA_KEY:secret,
    SIGNAGE_SECRET:'test',STUDIO_MEDIA:{get:async()=>{reads++;return {size:5,body:'cloud',
      httpMetadata:{contentType:'video/mp4'},httpEtag:'"test"'};}}};
  globalThis.fetch=(url,options)=>send(url.replace(env.UBUNTU_ORIGIN,base),options);
  await withMedia(new Request('https://studio.example/'),env,async()=>{
    const url=nativeURL(nativeMedia(),'GET',key,0,60);
    const read=(opts={},u=url)=>serveMedia(new Request(u,opts),mediaLocation,true);
    assert.equal((await read({},url+'0')).status,403);
    assert.equal(await (await read()).text(),'cloud');
    await writeFile(join(dir,key),'ubuntu');
    assert.equal(await (await read()).text(),'ubuntu');
    assert.equal((await read({method:'HEAD'})).headers.get('content-length'),'6');
    for(const [range,expected] of [['bytes=1-3','bun'],['bytes=4-','tu'],['bytes=-3','ntu']]){
      const r=await read({headers:{range}});
      assert.equal(r.status,206);assert.equal(await r.text(),expected);
    }
    assert.equal(reads,1);
    server.close();server.closeAllConnections();
    assert.equal(await (await read()).text(),'cloud');
    assert.equal(await (await read()).text(),'cloud');
    assert.equal(reads,3);
  });
});
