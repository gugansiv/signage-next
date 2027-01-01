#!/usr/bin/env python3
"""Pull an Ubuntu Studio snapshot through its API, merge into one cloud business.
No database access. No deletes, player keys, account imports or live broadcasts.
"""
import argparse, collections, getpass, hashlib, json, os, re, subprocess, sys, uuid
import unicodedata
from pathlib import Path
from urllib import request, error, parse

HOST = 'https://studio.bonappetitcafe.co.uk'
CONTAINER = 'ligera-studio-local-studio-1'
MEDIA = Path.home() / 'ligera-studio-8080/data/media'
KINDS = ('assets','screens','playlists','playlistGroups')
EXT = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif',
       'image/avif':'avif','video/mp4':'mp4','video/webm':'webm'}
class Halt(Exception): pass
def need(ok,reason):
    if not ok: raise Halt(reason)
def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKD',s.lower()) if c.isalnum())
def digest(stream):
    h=hashlib.sha256()
    for b in iter(lambda:stream.read(1024*1024),b''): h.update(b)
    return h.hexdigest()
def short(s): return hashlib.sha256(s.encode()).hexdigest()[:12]
def subset(ref,live):
    if isinstance(ref,dict): return isinstance(live,dict) and all(subset(v,live.get(k)) for k,v in ref.items())
    if isinstance(ref,list): return isinstance(live,list) and len(ref)==len(live) and all(subset(a,b) for a,b in zip(ref,live))
    return ref==live
def label(name,key):
    suffix=' [U-'+short(key)+']'
    name=name.strip()
    while len((name+suffix).encode('utf-16-le'))>200: name=name[:-1]
    return name+suffix

class Direct(request.HTTPRedirectHandler):
    def redirect_request(self,*a): return None
client=request.build_opener(request.ProxyHandler({}),Direct())
client.addheaders=[('User-Agent','LigeraStudio-WorkspaceSync/1.1'),('Accept','*/*')]
fetch=client.open
def transfer(url,key,body=None,mime=None):
    u=parse.urlsplit(url)
    ok=(u.netloc==parse.urlsplit(HOST).netloc and u.path=='/api/media-file'
        and parse.parse_qs(u.query).get('key')==[key])
    direct=re.fullmatch('[0-9a-f]{32}[.]r2[.]cloudflarestorage[.]com',u.netloc) and u.path=='/ligera-media/'+key
    need(u.scheme=='https' and (ok or direct),'Unexpected signed media address or object key.')
    if body is None:
        with fetch(url,timeout=300) as r:
            need(r.status==200,'Incomplete cloud preview.')
            return digest(r)
    req=request.Request(url,method='PUT',data=body,headers={'Content-Type':mime,
        'Content-Length':str(os.fstat(body.fileno()).st_size),'If-None-Match':'*'})
    try:
        with fetch(req,timeout=600) as r:need(200<=r.status<300,'Upload failed.')
    except error.HTTPError as e:
        if e.code!=412:raise
        print('Existing object. Checking registration and content.')
LOCAL_JS="""
(async()=>{
 const chunks=[];for await(const b of process.stdin)chunks.push(b);
 const {path,headers,body}=JSON.parse(Buffer.concat(chunks).toString());
 const res=await fetch('http://127.0.0.1:8080/api/'+path,
 {headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,redirect:'error'});
 const data=await res.json().catch(()=>({error:'Non-JSON local response'}));
 process.stdout.write(JSON.stringify([res.status,data]));
})().catch(()=>{console.error('Local Studio API unavailable inside the container');process.exit(1)})
"""
class API:
    def __init__(self,local):
        self.local=local
        self.name='Ubuntu' if local else 'Cloud'
        self.token=''
        self.studio=''
    def call(self,path,body=None):
        headers={'Content-Type':'application/json','User-Agent':'LigeraStudio-WorkspaceSync/1.0','Accept':'application/json'}
        if self.token:headers['x-access-token']=self.token
        if self.studio:headers['x-studio']=self.studio
        if self.local:
            need(path in ('session','logout','workspace?summary=1','studios'),'Unsupported local request')
            result=subprocess.run(['sudo','docker','exec','-i',CONTAINER,'node','-e',LOCAL_JS],
                input=json.dumps(dict(path=path,headers=headers,body=body)).encode(),stdout=subprocess.PIPE,timeout=90)
            need(result.returncode==0,'Cannot read the running Ubuntu Studio container.')
            status,data=json.loads(result.stdout)
        else:
            req=request.Request(HOST+'/api/'+path,headers=headers,data=None if body is None else json.dumps(body).encode())
            try:
                with fetch(req,timeout=120) as r:return json.load(r)
            except error.HTTPError as exc:
                status=exc.code
                try:data=json.load(exc)
                except ValueError:data={'error':'Request rejected. Ray '+exc.headers.get('cf-ray','unavailable')}
        need(200<=status<300,self.name+' '+path.split('?')[0]+' HTTP '+str(status)+' '+str(data.get('error',''))[:180])
        return data
    def login(self):
        print(self.name+' Studio login. Use the business OWNER account or leave username blank for platform admin.')
        username=input('Username: ').strip()
        body={'password':getpass.getpass(self.name+' Studio password: ')}
        if username:body['username']=username
        path='session' if self.local else ('auth/login' if username else 'admin-session')
        self.token=self.call(path,body)['token']
        need(self.token and self.token!='browser','API login did not return a usable session.')
        if not username:
            directory=self.call('studios')['studios']
            choices=[s for s in directory if norm(s['name'])=='bonappetitcafe' and s.get('status','active')=='active' and not s.get('purging')]
            need(len(choices)==1,'Cannot uniquely select active Bon Appetit Cafe. Use its owner account.')
            self.studio=choices[0]['id']
        w=self.read()
        need(w.get('role')=='owner','Owner rights required.')
        self.studio=w['studio']
        return w
    def read(self):
        w=self.call('workspace?summary=1')
        need(norm(w.get('business',''))=='bonappetitcafe' and w.get('studio') and
             (not self.studio or self.studio==w['studio']),self.name+' destination mismatch. Expected Bon Appetit Cafe.')
        return w
    def close(self):
        if self.token:
            try:self.call('logout',{})
            except Exception:print('Could not confirm '+self.name+' session logout.')
    def verify(self,a):
        url=self.call('preview?id='+parse.quote(a['id'],safe=''))['url']
        return transfer(url,a['path'])

def media_file(a,source):
    need(str(uuid.UUID(source))==source,'Invalid source studio ID.')
    root=MEDIA/source
    need(root.is_dir() and root.resolve()==root,'Check local media folder for '+source)
    name=Path(a.get('path') or '').name
    options=[root/name]+[root/(a['id']+'.'+x) for x in [EXT[a['mime']],'jpeg']]
    for p in options:
        if p.is_file() and p.resolve().parent==root and not p.is_symlink():return p
    raise Halt('Missing original file for '+ascii(a['name'])+'. No matching ID in '+str(root))
def rules(sc):
    if isinstance(sc.get('rules'),list):return sc['rules']
    return [dict(sc['schedule'],days=[])] if sc.get('schedule') else []
def check_source(w):
    for k in KINDS:
        rows=w.get(k,[])
        need(len({a['id'] for a in rows})==len(rows),'Duplicate source IDs in '+k)
    ids={k:{a['id'] for a in w.get(k,[])} for k in KINDS}
    programs=ids['playlists']|ids['playlistGroups']
    need(not w.get('campaigns') and not w.get('schedules'),'Separate campaign format detected. No writes made.')
    for p in w['playlists']:
        need(1<=len(p['items'])<=500,'Empty or oversized playlist: '+ascii(p['name']))
        for i in p['items']:
            need(i['asset'] in ids['assets'] and 'seconds' in i,'Unsupported item in '+ascii(p['name']))
            need(not set(i)-{'asset','seconds','rule'},'Unsupported item fields: '+str(list(set(i)-{'asset','seconds','rule'})))
            sc=(i.get('rule') or {}).get('screen')
            need(not sc or sc in ids['screens'],'Missing screen in playlist restrictions')
        d=p.get('display') or {}
        for field in ('logo','side','bottom'):
            need(not d.get(field) or d[field] in ids['assets'],'Missing display asset')
        need(not d.get('ad') or d['ad'] in ids['playlists'],'Missing ad playlist')
    for g in w.get('playlistGroups',[]):
        need(1<=len(g['members'])<=10 and set(g['members'])<=ids['playlists'],'Invalid playlist group')
    for sc in w['screens']:
        rs=rules(sc)
        need(len(rs)<=20 and all(r['playlist'] in programs for r in rs),'Invalid schedule')
        need(not sc.get('playlist') or sc['playlist'] in programs,'Missing default program')
        need(sc.get('playlist') or all(r.get('campaign') for r in rs),'Unsupported schedule without a default playlist')

class Sync:
    def __init__(self,source,dest,api):
        check_source(source)
        need(norm(dest.get('business',''))=='bonappetitcafe','Wrong cloud business')
        self.src,self.w,self.api=source,dest,api
        self.dest=dest['studio']
        need(self.dest==str(uuid.UUID(self.dest)),'Expected a cloud tenant, not the platform home.')
        self.prefix='media/'+self.dest+'/'
        self.scope=source['studio']+'-'+self.dest
        self.mapping={}
        self.writes=0
        self.cache={}
        self.files={}
        self.log=Path.home()/('.ligera-sync-'+short(self.scope)+'.json')
        self.owned=json.loads(self.log.read_text()) if self.log.exists() else {}
    def save(self):
        tmp=self.log.with_suffix('.tmp-'+uuid.uuid4().hex)
        with tmp.open('x') as f:
            json.dump(self.owned,f)
            f.flush()
            os.fsync(f.fileno())
        tmp.replace(self.log)
    def write(self,action,**fields):
        res=self.api.call('workspace',dict(fields,action=action,version=self.w['version']))
        need(res.get('saved'),'Save not confirmed.')
        self.writes+=1
        self.w=self.api.read()
        need(self.w['studio']==self.dest,'Cloud business changed')
    def find(self,k,ident):
        return next((x for x in self.w.get(k,[]) if x['id']==ident),None)
    def managed(self,k,src,action,fields):
        key=k+':'+src['id']
        label_id=label(src['name'],self.scope+key)
        data=dict(fields,name=label_id)
        if key in self.owned:
            row=self.find(k,self.owned[key])
            need(row and row['name'].endswith(' [U-'+short(self.scope+key)+']'),'Unrecognized managed record. Review cloud names before continuing.')
        else:
            need(not any(x['name']==label_id for x in self.w.get(k,[])),
                 'Untracked import already exists. Keep the original mapping file: '+ascii(label_id))
            extra={'registrationId':str(uuid.uuid4())} if k=='screens' else {}
            self.write(action,**data,**extra)
            matches=[x for x in self.w[k] if x['name']==label_id]
            need(len(matches)==1,'Could not identify the created record.')
            row=matches[0]
            self.owned[key]=row['id']
            self.save()
        ident=row['id']
        if not subset(data,row):
            self.write('editScreen' if k=='screens' else action,id=ident,**data)
            row=self.find(k,ident)
        need(subset(data,row),'Cloud did not retain expected fields: '+ascii(label_id))
        self.mapping[src['id']]=ident
        return row
    def plan(self,reuse=False):
        need(self.w.get('mediaStorage')=='r2','Cloud storage not ready.')
        self.reuse=reuse
        if reuse:
            print('Reusing only cloud records with exact content-derived import keys. Remote bytes not rechecked.')
        else:
            print('Comparing actual file contents. This can take several minutes.')
        self.by_path={}
        for a in self.w['assets']:
            if a.get('storage')=='r2':
                need(a['path'].startswith(self.prefix),'Unexpected cloud path.')
                need(a['path'] not in self.by_path,'Ambiguous duplicate storage key.')
                self.by_path[a['path']]=a
                if not reuse:
                    sha=self.api.verify(a)
                    self.cache.setdefault((sha,a['mime']),[]).append(a)
        total=0
        missing=[]
        for a in self.src['assets']:
            if a['mime'] in ('text/html','text/plain'):continue
            need(a['mime'] in EXT,'Unsupported media type '+a['mime'])
            p=media_file(a,self.src['studio'])
            with p.open('rb') as f:sha=digest(f)
            size=p.stat().st_size
            self.files[a['id']]=(p,sha,size)
            if not self.match(a):
                if reuse:
                    missing.append(ascii(a['name']))
                    continue
                need(0<size<=(100000000 if self.w.get('workerUploadLimit',True) else 250*1024*1024),
                     'File outside upload size limit: '+ascii(a['name']))
                total+=size
        if reuse:
            print('Matched by import key:',len(self.files)-len(missing),'of',len(self.files))
            need(not missing,'No changes. Unmatched media or validity differences: '+', '.join(missing[:6])+'. Run without --reuse-imported to compare downloads.')
        print('New media estimate: %.2f MB'%(total/1e6))
        print('Cloud records previously managed by this installation:',len(self.owned))
        print('Do not remove the ID mapping:',self.log)
    def match(self,a):
        candidates=self.cache.get((self.files[a['id']][1],a['mime']),[])
        previous=self.prefix+str(uuid.uuid5(uuid.UUID(self.dest),'ligera-import:'+self.files[a['id']][1]))+'.'+EXT[a['mime']]
        if self.reuse:
            newer=self.prefix+str(uuid.uuid5(uuid.UUID(self.dest),self.scope+a['id']+self.files[a['id']][1]))+'.'+EXT[a['mime']]
            for path in (newer,previous):
                c=self.by_path.get(path)
                if c and c['mime']==a['mime'] and all((c.get(k) or '')==(a.get(k) or '') for k in ('category','from','until')):
                    return c
            return None
        for c in candidates:
            if c['path']==previous and all((c.get(k) or '')==(a.get(k) or '') for k in ('category','from','until')):return c
            if all((c.get(k) or '')==(a.get(k) or '') for k in ('name','category','from','until')):return c
        return None
    def media(self):
        for n,a in enumerate(self.src['assets'],1):
            print('Media',n,'/',len(self.src['assets']),ascii(a['name']),flush=True)
            mime=a['mime']
            if mime in ('text/html','text/plain'):
                web=mime=='text/html'
                fields={'url':a['url']} if web else {'text':a['text']}
                row=self.managed('assets',a,'web' if web else 'notice',fields)
                name=row['name']
            else:
                row=self.match(a)
                if row:
                    self.mapping[a['id']]=row['id']
                    continue
                need(not self.reuse,'Cloud media mapping changed. Stopping without uploading.')
                p,sha,size=self.files[a['id']]
                key=self.prefix+str(uuid.uuid5(uuid.UUID(self.dest),self.scope+a['id']+sha))+'.'+EXT[mime]
                row=next((x for x in self.w['assets'] if x.get('path')==key),None)
                if not row:
                    with p.open('rb') as f:
                        need(digest(f)==sha,'Local file changed. Run again.')
                        f.seek(0)
                        target=self.api.call('upload',dict(action='authorize',pathname=key,mime=mime,size=size))
                        need(target['provider']=='r2','Unexpected upload provider')
                        transfer(target['uploadUrl'],key,f,mime)
                    self.write('asset',path=key,name=a['name'],mime=mime,storage='r2')
                    row=next((x for x in self.w['assets'] if x.get('path')==key),None)
                need(row and row.get('storage')=='r2' and self.api.verify(row)==sha,'Cloud verification failed.')
                name=a['name']
                self.mapping[a['id']]=row['id']
            detail={k:a.get(k) or '' for k in ('category','from','until')}
            if row['name']!=name or any((row.get(k) or '')!=v for k,v in detail.items()):
                self.write('assetDetails',name=name,id=row['id'],**detail)
    def run(self):
        self.media()
        groups=collections.defaultdict(list)
        for sc in self.src['screens']:
            row=self.managed('screens',sc,'screen',{'location':sc.get('location') or 'Café'})
            if sc.get('group'):groups[sc['group']].append(row['id'])
        for sc in self.src['screens']:
            row=self.find('screens',self.mapping[sc['id']])
            if row.get('group') and not sc.get('group'):
                raise Halt('Cloud still has a group on '+ascii(row['name'])+'. Resolve that group before retrying.')
        for g,members in groups.items():
            group=label(g,self.scope+'group:'+g)
            current={s['id'] for s in self.w['screens'] if s.get('group')==group}
            need(current<=set(members),'Group membership conflict. No screens detached.')
            if current!=set(members):self.write('group',name=group,members=members)
        def playlist(p,final):
            items=[]
            for x in p['items']:
                item=dict(asset=self.mapping[x['asset']],seconds=x['seconds'])
                if x.get('rule'):
                    rule=x['rule'].copy()
                    if rule.get('screen'):rule['screen']=self.mapping[rule['screen']]
                    item['rule']=rule
                items.append(item)
            data={'items':items}
            if p.get('loop') is False:data['loop']=False
            if p.get('validity'):data['validity']=p['validity']
            if final and p.get('display'):
                d=p['display'].copy()
                for k in ('side','bottom','logo','ad'):
                    if d.get(k):d[k]=self.mapping[d[k]]
                data['display']=d
            row=self.managed('playlists',p,'playlist',data)
            if final and not p.get('display') and row.get('display'):
                raise Halt('Cloud layout needs a manual reset on '+ascii(row['name']))
            if final and p.get('loop',True) and row.get('loop') is False:
                self.write('playlist',id=row['id'],name=row['name'],loop=True,**data)
            if final and not p.get('validity') and row.get('validity'):
                self.write('playlist',id=row['id'],name=row['name'],validity=None,**data)
        for p in self.src['playlists']:
            if 'playlists:'+p['id'] not in self.owned:playlist(p,False)
            else:self.mapping[p['id']]=self.owned['playlists:'+p['id']]
        for p in self.src['playlists']:playlist(p,True)
        for g in self.src.get('playlistGroups',[]):
            self.managed('playlistGroups',g,'playlistGroup',dict(members=[self.mapping[i] for i in g['members']]))
        for sc in self.src['screens']:
            ident=self.mapping[sc['id']]
            row=self.find('screens',ident)
            default=self.mapping.get(sc.get('playlist'))
            rs=[dict(r,playlist=self.mapping[r['playlist']],days=r.get('days',[])) for r in rules(sc)]
            if row.get('playlist')==default and subset(rs,rules(row)):continue
            if default:
                self.write('program',id=ident,playlist=default,rules=rs)
            else:
                self.write('clearProgram',id=ident)
                for r in reversed(rs):
                    self.write('campaign',targets=[ident],rule=r,name=r['campaign'])
            row=self.find('screens',ident)
            need(row.get('playlist')==default and subset(rs,rules(row)),'Program verification failed.')
        for k in KINDS:
            need(all(self.find(k,self.mapping[x['id']]) for x in self.src.get(k,[])),'Verification failed: '+k)
        for sc in self.src['screens']:
            if sc.get('group'):
                need(self.find('screens',self.mapping[sc['id']]).get('group')==label(sc['group'],self.scope+'group:'+sc['group']),'Screen group verification failed.')
        print('Verified mapped records. Cloud saves:',self.writes)
        summary('Cloud after',self.w)
        print('Pair each physical player with its imported screen in cloud Studio when ready.')

def summary(title,w):
    print(title,ascii(w['business']),w['studio'])
    print('  ',{k:len(w.get(k,[])) for k in KINDS})
    for s in w['screens']:
        print('  Screen:',ascii(s['name']),'schedule rules:',len(rules(s)),'campaigns:',sum(bool(r.get('campaign')) for r in rules(s)))
def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser()
    parser.add_argument('--source',required=True,type=uuid.UUID)
    parser.add_argument('--apply',action='store_true')
    parser.add_argument('--reuse-imported',action='store_true',help='Require all binary assets to have exact prior import keys. No media transfers.')
    parser.add_argument('--destination',type=uuid.UUID)
    args=parser.parse_args()
    need(os.getuid()!=0,'Run as your Ubuntu login, without sudo on python3.')
    need(subprocess.run(['sudo','-v']).returncode==0,'Docker access requires sudo.')
    local=API(True);cloud=API(False)
    try:
        a=local.login()
        need(a['studio']==str(args.source),'The local business does not match the selected Ubuntu media folder.')
        summary('Local',a)
        b=cloud.login()
        need(not args.destination or str(args.destination)==b['studio'],'Wrong cloud workspace.')
        summary('Cloud before',b)
        sync=Sync(a,b,cloud)
        sync.plan(args.reuse_imported)
        if not args.apply:
            print('Preview only. No media or workspace changes.')
            return
        print('Creates separate Ubuntu-labelled screens, playlists and groups. Re-running updates imported records.')
        print('Existing unrelated cloud screens stay in place. No automatic device pairing or deletion.')
        need(input('Type SYNC BON to continue: ').strip()=='SYNC BON','Cancelled.')
        need(local.read()['version']==a['version'] and cloud.read()['version']==b['version'],'Workspace changed. Run again.')
        sync.run()
    finally:
        cloud.close();local.close()
if __name__=='__main__':
    try:main()
    except Halt as e:sys.exit('Stopped: '+str(e))
    except error.HTTPError as e:sys.exit('Media HTTP '+str(e.code)+' Ray '+str(e.headers.get('cf-ray','unavailable'))+' - keep originals and retry after resolving the error.')
    except (KeyboardInterrupt,EOFError):sys.exit('Interrupted. Keep the ID mapping and rerun.')
    except Exception as e:sys.exit('Stopped at line '+str(__import__('traceback').extract_tb(e.__traceback__)[-1].lineno)+': '+type(e).__name__+'. Keep originals and ID mapping.')
