import test from 'node:test';
import assert from 'node:assert/strict';
import {withMedia,serveMedia} from '../lib/native-media.js';
import {mediaLocation,r2URL,r2Head,r2Digest,purgeR2Studio} from '../lib/r2-media.js';
import {inventory} from '../lib/r2-budget.js';

test('bound private R2 supports create-only upload, metadata, range video, inventory and scoped purge',async()=>{
  const key='media/00000000-0000-4000-8000-000000000001.mp4';
  const mime='video/mp4';
  const meta={key,size:3,httpMetadata:{contentType:mime},httpEtag:'"item"'};
  let saved=false,deleted=[];
  const bucket={
    async put(k,body,opts){
      assert.equal(k,key);
      assert.equal(opts.onlyIf.get('if-none-match'),'*');
      if(saved)return null;
      assert.equal(await new Response(body).text(),'abc');
      saved=true;
      return meta;
    },
    async head(){return meta;},
    async get(k,opts={}){
      assert.equal(k,key);
      return opts.range?{...meta,body:'bc',range:{offset:1,length:2}}:{...meta,body:new Response('abc').body};
    },
    async list(){return {objects:[meta],truncated:false};},
    async delete(keys){deleted=keys;}
  };
  const req=new Request('https://studio.example/api/upload');
  await withMedia(req,{STUDIO_MEDIA:bucket,SIGNAGE_SECRET:'x'.repeat(64)},async()=>{
    const call=(url,opts)=>serveMedia(new Request(url,opts),mediaLocation,true);
    const upload=r2URL('PUT',key,mime,3);
    const put=()=>call(upload,{method:'PUT',body:'abc',headers:{'Content-Type':mime,'Content-Length':'3','If-None-Match':'*'}});
    assert.equal((await call(upload)).status,403);
    assert.equal((await put()).status,201);
    assert.equal((await put()).status,412);
    assert.equal((await r2Head(key,mime)).size,3);
    assert.equal((await r2Digest(key,mime,3)).size,3);
    const url=r2URL('GET',key,mime);
    assert.equal((await call(url.replace('001.mp4','002.mp4'))).status,403);
    assert.equal((await call(r2URL('GET',key,mime,0,-1))).status,403);
    const video=await call(url,{headers:{Range:'bytes=1-2'}});
    assert.equal(video.status,206);
    assert.equal(video.headers.get('content-range'),'bytes 1-2/3');
    assert.equal(await video.text(),'bc');
    assert.equal(await inventory(async()=>{}),3);
    await assert.rejects(purgeR2Studio('00000000-0000-4000-8000-000000000002',async()=>{}));
    assert.deepEqual(deleted,[]);
    await purgeR2Studio('cafe',async()=>{});
    assert.deepEqual(deleted,[key]);
  });
});
