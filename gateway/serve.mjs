import {createServer} from 'node:http';
import {open} from 'node:fs/promises';
import {timingSafeEqual} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {proof} from '../lib/replica.js';
import {mediaLocation,MAX_MEDIA} from '../lib/r2-media.js';

export function gateway(root, secret) {
  if(!/^[a-f0-9]{64}$/.test(secret||'')) throw Error('Invalid UBUNTU_MEDIA_KEY');
  return createServer(async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    const fail=status=>res.writeHead(status).end();
    const key=req.url.slice(1), mime=mediaLocation(key), method=req.method;
    const {'x-time':time,'x-proof':sig,range=''}=req.headers;
    if(!mime || !['GET','HEAD'].includes(method) || !/^\d{13}$/.test(time) ||
       Math.abs(Date.now()-Number(time))>60000 || !/^[a-f0-9]{64}$/.test(sig) ||
       !timingSafeEqual(Buffer.from(sig),Buffer.from(proof(secret,method,key,range,time)))) return fail(403);
    let file;
    try {
      file=await open(join(root,key),'r');
      const stat=await file.stat(), size=stat.size;
      if(!stat.isFile() || !size || size>MAX_MEDIA)return fail(404);
      let start=0,end=size-1;
      if(range) {
        const m=range.match(/^bytes=(\d*)-(\d*)$/);
        if(!m||(!m[1]&&!m[2]))return fail(416);
        start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
        if(m[1]&&m[2])end=Math.min(end,Number(m[2]));
        if(start>end)return fail(416);
        res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size);
      }
      res.writeHead(range?206:200,{'Content-Type':mime,'Content-Length':end-start+1,
        'Accept-Ranges':'bytes','X-Replica-Time':time});
      if(method==='HEAD')return res.end();
      await pipeline(file.createReadStream({start,end}),res);
    } catch(e) {
      if(res.headersSent)res.destroy();
      else fail(e.code==='ENOENT'?404:503);
    } finally {await file?.close();}
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  gateway(process.env.LIGERA_REPLICA_DIR||'/var/lib/ligera-replica',process.env.UBUNTU_MEDIA_KEY)
    .listen(18083,'127.0.0.1');
