import importlib.util as mod
import subprocess,tempfile,os,json,uuid,hashlib,copy
from pathlib import Path
spec=mod.spec_from_file_location('sync',Path(__file__).with_name('studio-sync.py'))
s=mod.module_from_spec(spec);spec.loader.exec_module(s)
uid=lambda:str(uuid.uuid4())
cloud=uid()
source=uid()
original=dict(name='Live',id='live',playlist=None)
dst=dict(assets=[],screens=[original],playlists=[],version='new',studio=cloud,mediaStorage='r2',business='Bon Appetit Cafe')
src=dict(studio=source,assets=[dict(id='n',name='Notice',mime='text/plain',text='hello'),
 dict(id='img',name='Poster',mime='image/png',path='media/'+source+'/poster.png')],
 screens=[dict(id='s1',name='Left',group='Wall',playlist='g',rules=[dict(playlist='p2',days=[1],campaign='Breakfast',start='07:00',end='10:00',mode='mixed',every=2)]),
 dict(id='s2',name='Right',group='Wall',playlist='p2',schedule=dict(playlist='p1',start='13:00',end='16:00'))],
 playlists=[dict(id='p1',name='Menu',items=[dict(asset='img',seconds=4,rule=dict(screen='s1'))],
 display=dict(layout='2a',rotate=90,side='img',ticker='',fit='cover',ad='p2',every=2,orientation='portrait')),
 dict(id='p2',name='Ads',items=[dict(asset='n',seconds=8)],loop=False)],
 playlistGroups=[dict(id='g',name='Both',members=['p1','p2'])])
class Fake:
 def read(self):return dst
 def verify(self,a):return hashlib.sha256(b'image').hexdigest()
 def call(self,route,cmd):
  global dst
  if route=='upload':return dict(provider='r2',uploadUrl='fake')
  assert route=='workspace' and cmd['version']==dst['version']
  code="""import {update} from './lib/model.js';import {readFileSync} from 'node:fs';
const [d,b,id]=JSON.parse(readFileSync(0));update(d,b,id);
if(b.action==='asset')d.assets.at(-1).storage='r2';
console.log(JSON.stringify(d))"""
  ident=cloud+'~'+cmd['registrationId'] if cmd['action']=='screen' else uid()
  dst=json.loads(subprocess.check_output(['node','--input-type=module','-e',code],input=json.dumps([dst,cmd,ident]).encode()))
  dst['version']=uid()
  return dict(saved=True)
with tempfile.TemporaryDirectory() as temp:
 os.environ['HOME']=temp
 s.MEDIA=Path(temp)
 (s.MEDIA/source).mkdir()
 (s.MEDIA/source/'poster.png').write_bytes(b'image')
 s.transfer=lambda *args:None
 def run():
  syn=s.Sync(src,dst,Fake())
  syn.plan();syn.run()
  assert dst['screens'][0]==original
  assert len(dst['screens'])==3 and len(dst['playlists'])==2
  assert dst['screens'][1]['rules'][0]['campaign']=='Breakfast'
  assert dst['playlists'][0]['items'][0]['rule']['screen']==dst['screens'][1]['id']
  assert dst['playlists'][0]['display']['ad']==dst['playlists'][1]['id']
  return syn.writes
 assert run()>0
 assert run()==0
 src['screens'][0]['rules'][0]['every']=4
 assert run()==1
 assert dst['screens'][1]['rules'][0]['every']==4
 print('All tests passed')

class MetadataOnly(Fake):
 def verify(self,a):raise AssertionError('No remote reads expected')
 def call(self,route,cmd):
  assert route=='workspace' and cmd['action']!='asset'
  return super().call(route,cmd)
with tempfile.TemporaryDirectory() as temp:
 os.environ['HOME']=temp
 s.MEDIA=Path(temp)
 (s.MEDIA/source).mkdir()
 (s.MEDIA/source/'poster.png').write_bytes(b'image')
 sha=hashlib.sha256(b'image').hexdigest()
 def entry(name):
  return dict(id=uid(),storage='r2',name=name,mime='image/png',path='media/'+cloud+'/'+str(uuid.uuid5(uuid.UUID(cloud),'ligera-import:'+name))+'.png')
 dst=dict(assets=[entry('unrelated')],screens=[original],playlists=[],version='new',studio=cloud,mediaStorage='r2',business='Bon Appetit Cafe')
 try:s.Sync(src,dst,MetadataOnly()).plan(True)
 except s.Halt as e:assert 'Unmatched media' in str(e)
 else:raise AssertionError('Missing key accepted')
 dst['assets'].append(entry(sha))
 src['screens'].append(dict(id='s3',name='Screen 3',playlist='p1',rules=[dict(playlist='p2',start=str(i+10)+':00',end=str(i+11)+':00',days=[1]) for i in range(6)]))
 for i in range(21):src['playlists'].append(dict(id=uid(),name='List '+str(i),items=[dict(asset='img',seconds=5)]))
 for attempt in range(2):
  syn=s.Sync(src,dst,MetadataOnly());syn.plan(True);syn.run()
  assert len(dst['screens'])==4 and len(dst['playlists'])==23 and dst['screens'][0]==original
  assert len(dst['screens'][-1]['rules'])==6 and dst['playlists'][0]['items'][0]['asset']==dst['assets'][1]['id']
  if attempt:assert syn.writes==0
 print('Metadata-only test passed')
