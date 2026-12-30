import {reserve,reserveUpload} from './r2-budget.js';
import { directory } from './accounts.js';
import { readForUpdate, writeSnapshot } from './workspace-store.js';
import { validMedia, workspacePath, home } from './studios.js';
import { fail } from './model.js';
import { r2Config, r2WriteEnabled, r2URL, r2Head, r2Digest, mediaLocation, MAX_MEDIA } from './r2-media.js';
export async function migrateMedia(req){
  if(!r2Config())fail('Cloudflare R2 is not configured.',503);
  const b=req.body, dir=await directory({headers:req.headers,method:'GET'});
  if(b.action==='studios')return {studios:dir.studios.map(s=>({id:s.id,name:s.name}))};
  const studio=dir.studios.find(s=>s.id===b.studio);
  if(!studio||studio.purging)fail('Studio is not available for migration.',404);
  const path=workspacePath(studio.id), snapshot=await readForUpdate(path);
  if(b.action==='list')return {assets:(snapshot?.data.assets||[]).filter(a=>validMedia(studio.id,a.path)&&mediaLocation(a.path)===a.mime).map(a=>({id:a.id,name:a.name,path:a.path,mime:a.mime,storage:a.storage||'legacy'}))};
  const asset=snapshot?.data.assets.find(a=>a.id===b.id);
  if(!asset||!validMedia(studio.id,asset.path)||mediaLocation(asset.path)!==asset.mime)fail('Media asset not found.',404);
  if(asset.storage)fail('Media is already stored.',409);
  if(b.action==='prepare'){
    if(!r2WriteEnabled())fail('Enable R2 uploads to restore media.',503);
    if(!Number.isSafeInteger(b.size)||b.size<1||b.size>MAX_MEDIA)fail('Invalid source size.');
    await reserveUpload(b.size);
    return {uploadUrl:r2URL('PUT',asset.path,asset.mime,b.size,1800)};
  }
  if(b.action==='verify'||b.action==='commit'){
    if(!Number.isSafeInteger(b.size)||b.size<1||b.size>MAX_MEDIA||!(/^[a-f0-9]{64}$/).test(b.sha256||''))fail('Invalid verification data.');
    await reserve('b',2);
    const h=await r2Head(asset.path,asset.mime);
    if(h.size!==b.size)fail('Cloudflare R2 size mismatch.',409);
    const m=await r2Digest(asset.path,asset.mime,b.size);
    if(m.sha256!==b.sha256||m.size!==b.size)fail('Cloudflare R2 copy failed checksum verification.',409);
    if(b.action==='verify')return {verified:true};
    asset.storage='r2';delete asset.url;
    await writeSnapshot(path,snapshot.data,snapshot);
    return {migrated:true};
  }
  fail('Unknown migration action.');
}

