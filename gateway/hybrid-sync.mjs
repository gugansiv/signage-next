// Read-only R2 replica. Never deletes or overwrites existing media.
import {mkdir,stat,rename,unlink,open} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {presignR2,r2URL,r2Config,mediaLocation,MAX_MEDIA} from '../lib/r2-media.js';
const root=resolve(process.env.LIGERA_REPLICA_DIR||'/var/lib/ligera-replica');
const config=r2Config();
if(!config)throw Error('Missing R2 read-only credentials');
const decode=s=>s.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'");
async function request(url){const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(180000)});if(!r.ok)throw Error('R2 HTTP '+r.status);return r;}
await mkdir(root,{recursive:true,mode:0o700});
let token, copied=0, skipped=0, total=0;
const entries=[];
for(let page=0;;page++){
 if(page>=100)throw Error('Inventory pagination limit');
 const xml=await (await request(presignR2('GET','',{}, {'list-type':'2',prefix:'media/',...(token?{'continuation-token':token}:{})},120,config))).text();
 const blocks=[...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)];
 if(!xml.includes('</ListBucketResult>')||Number(xml.match(/<KeyCount>(\d+)<\/KeyCount>/)?.[1])!==blocks.length)throw Error('Invalid inventory');
 for(const [,block] of blocks){const key=decode(block.match(/<Key>([^<]+)<\/Key>/)?.[1]||'');const size=Number(block.match(/<Size>(\d+)<\/Size>/)?.[1]);if(!mediaLocation(key))continue;if(!Number.isSafeInteger(size)||size<1||size>MAX_MEDIA)throw Error('Invalid media size');total+=size;entries.push({key,size});}
 if(xml.includes('<IsTruncated>false</IsTruncated>'))break;
 token=decode(xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1]||'');if(!token)throw Error('Missing continuation token');
}
if(total>5000000000)throw Error('Replica inventory exceeds 5 GB policy');
for(const {key,size} of entries){
 const dest=resolve(root,key);await mkdir(dirname(dest),{recursive:true,mode:0o700});
 const existing=await stat(dest).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
 if(existing){if(!existing.isFile()||existing.size!==size)throw Error('Existing replica mismatch: '+key);skipped++;continue;}
 const tmp=dest+'.'+randomUUID()+'.partial';let f;
 try{const r=await request(r2URL('GET',key,mediaLocation(key),0,120,config));if(Number(r.headers.get('content-length'))!==size||r.headers.get('content-type')!==mediaLocation(key))throw Error('Media metadata mismatch');f=await open(tmp,'wx',0o600);let count=0;const hash=createHash('sha256');for await(const chunk of r.body){count+=chunk.length;if(count>size)throw Error('Oversize response');hash.update(chunk);await f.writeFile(chunk);}if(count!==size)throw Error('Incomplete media');await f.sync();await f.close();f=null;await rename(tmp,dest);console.log('Copied',key,hash.digest('hex'));copied++;}finally{if(f)await f.close();await unlink(tmp).catch(()=>{});}
}
console.log(JSON.stringify({copied,skipped,inventoryBytes:total}));
