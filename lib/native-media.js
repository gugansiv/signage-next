import {replicaRead} from './replica.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, timingSafeEqual } from 'node:crypto';

const scope = new AsyncLocalStorage();
export const nativeMedia = () => scope.getStore();
export const withMedia = (request, env, run) => scope.run(
  env.STUDIO_MEDIA && env.SIGNAGE_SECRET ? {
    replica:env.UBUNTU_ORIGIN, replicaKey:env.UBUNTU_MEDIA_KEY,
    bucket:env.STUDIO_MEDIA, secret:env.SIGNAGE_SECRET, origin:new URL(request.url).origin
  } : undefined, run
);

function signature(config, method, key, size, expires) {
  return createHmac('sha256',config.secret)
    .update(JSON.stringify(['studio-media-v1',config.origin,method,key,size,expires])).digest('hex');
}

export function nativeURL(config,method,key,size,ttl) {
  const expires = Math.floor(Date.now()/1000)+ttl;
  const sig = signature(config,method,key,size,expires);
  return config.origin+'/api/media-file?'+new URLSearchParams({key,size,expires,sig});
}

export async function serveMedia(request,mediaLocation,writeEnabled) {
  const config=nativeMedia();
  const reject=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
  if(!config)return reject(503);
  const params=new URL(request.url).searchParams;
  const key=params.get('key'), mime=mediaLocation(key);
  const method=request.method==='HEAD'?'GET':request.method;
  const size=Number(params.get('size')),expires=Number(params.get('expires'));
  const sig=params.get('sig')||'';
  if(!mime||!['GET','PUT'].includes(method)||!Number.isSafeInteger(expires)||
    expires<=Date.now()/1000||!Number.isSafeInteger(size)||!/^[a-f0-9]{64}$/.test(sig)||
    !timingSafeEqual(Buffer.from(sig),Buffer.from(signature(config,method,key,size,expires))))return reject(403);
  const bucket=config.bucket;
  try {
    if(method==='PUT'){
      if(!writeEnabled||size<1||size>100000000||!request.body||
        request.headers.get('content-length')!==String(size)||request.headers.get('content-type')!==mime||
        request.headers.has('content-encoding')||request.headers.get('if-none-match')!=='*')return reject(400);
      const saved=await bucket.put(key,request.body,{
        httpMetadata:{contentType:mime},onlyIf:new Headers({'If-None-Match':'*'})
      });
      return reject(saved?201:412);
    }
    const head=request.method==='HEAD';
    const range=!head&&request.headers.get('range');
    if(range&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(range))return reject(416);
    const local=await replicaRead(config,request.method,key,mime,range);
    if(local)return local;
    const object=head?await bucket.head(key):await bucket.get(key,range?{range:new Headers({range})}:{});
    if(!object||object.httpMetadata?.contentType!==mime)return reject(404);
    const headers=new Headers({'Content-Type':mime,'Content-Length':String(object.size),
      'Cache-Control':'private, no-store','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; sandbox",'X-Studio-Source':'r2','ETag':object.httpEtag});
    if(range&&object.range){
      const {offset,length}=object.range;
      headers.set('Content-Length',String(length));
      headers.set('Content-Range',`bytes ${offset}-${offset+length-1}/${object.size}`);
      return new Response(object.body,{status:206,headers});
    }
    return new Response(head?null:object.body,{headers});
  }catch(error){
    if(error?.code===10039)return reject(416);
    return reject(503);
  }
}
