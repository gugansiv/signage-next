import {createHmac} from 'node:crypto';

export function proof(secret, method, key, range, time) {
  return createHmac('sha256', secret)
    .update(JSON.stringify(['replica-v1', method, key, range, time])).digest('hex');
}

let unavailableUntil=0;
export async function replicaRead(config, method, key, mime, range, send=fetch) {
  const {replica, replicaKey}=config;
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(replica || '') ||
      !/^[a-f0-9]{64}$/.test(replicaKey || '') || Date.now()<unavailableUntil) return;
  const time=String(Date.now());
  const headers={'x-time':time,'x-proof':proof(replicaKey,method,key,range||'',time),
    'accept-encoding':'identity',...(range?{range}:{})};
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),1800);
  let response;
  try {
    response=await send(replica+'/'+key,{method,headers,redirect:'error',signal:controller.signal});
    const h=response.headers, length=Number(h.get('content-length'));
    const parts=h.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
    if (response.status!==(range?206:200) || h.get('content-type')!==mime ||
        h.get('x-replica-time')!==time || !Number.isSafeInteger(length) || length<1 ||
        length>262144000 || (method==='GET'&&!response.body) ||
        (range && (!parts || +parts[2]-parts[1]+1!==length || +parts[2]>=+parts[3]))) {
      if(response.status>=500) unavailableUntil=Date.now()+30000;
      controller.abort();
      return;
    }
    const safe={'Content-Type':mime,'Content-Length':String(length),'Cache-Control':'private, no-store',
      'Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','X-Studio-Source':'ubuntu',
      'Content-Security-Policy':"default-src 'none'; sandbox"};
    if(range) safe['Content-Range']=parts[0];
    return new Response(response.body,{headers:safe,status:response.status});
  } catch {
    unavailableUntil=Date.now()+30000;
  } finally { clearTimeout(timer); }
}
