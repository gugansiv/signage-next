import test from 'node:test';
import assert from 'node:assert/strict';
import {playbackBuffer, upcoming} from '../src/playback-buffer.js';

const img={mime:'image/png',url:'blob:1'};
const clip={mime:'video/mp4',url:'blob:2'};
const ad={mime:'image/jpeg',url:'blob:3'};
const screen={mime:'text/html',url:'https://example.org'};

test('prepares only the next eligible slot, including ordinary ad rotation and no-loop endings',()=>{
  const items=[img,{advert:true},clip];
  const pick=(index,loop)=>upcoming(items,[img,ad],index,1,null,null,null,loop);
  assert.equal(pick(0,false),ad);
  assert.equal(pick(1,false),clip);
  assert.equal(pick(2,false),undefined);
  assert.equal(pick(2,true),img);
});

test('mixed campaign preview follows the exact cursor without moving it',()=>{
  const cursor=Object.freeze({index:1,regular:1,adIndex:0});
  assert.equal(upcoming([img,clip],[ad],0,0,cursor,{campaign:false},2,false),ad);
  const after={index:2,regular:2,adIndex:0};
  assert.equal(upcoming([img,clip],[ad],0,0,after,{campaign:true},2,false),undefined);
});

function fixture() {
  const created=[],released=[];
  const buffer=playbackBuffer((item,preload)=>{
    const node={item,preload,tagName:item===clip?'VIDEO':'IMG',
      decode:async()=>{node.decoding=true;}};
    created.push(node);
    return node;
  },node=>released.push(node));
  return {buffer,created,released};
}

test('image decode starts ahead of playback and promotion reuses the original node',()=>{
  const {buffer,created,released}=fixture();
  buffer.prepare(img,false);
  assert.equal(created[0].decoding,true);
  assert.equal(buffer.take(img),created[0]);
  buffer.clear();
  assert.equal(created.length,1);
  assert.equal(released.length,0);
});

test('speculation avoids iframes, bounds decoder use, and releases discarded slots',()=>{
  const {buffer,created,released}=fixture();
  buffer.prepare(screen,false);
  assert.equal(created.length,0);
  buffer.prepare(clip,true);
  assert.equal(created[0].preload,'metadata');
  buffer.prepare(clip,false);
  assert.equal(created[1].preload,'auto');
  buffer.clear();
  buffer.clear();
  assert.deepEqual(released,created);
});

test('failed or stale warmups are never promoted',()=>{
  const {buffer,created,released}=fixture();
  buffer.prepare(clip,false);
  created[0].error=true;
  assert.notEqual(buffer.take(clip),created[0]);
  buffer.prepare(img,false);
  assert.notEqual(buffer.take({...img,url:'blob:4'}),created[2]);
  buffer.prepare(img,false);
  created[4].complete=true;
  created[4].naturalWidth=0;
  assert.notEqual(buffer.take(img),created[4]);
  assert.deepEqual(released,[created[0],created[2],created[4]]);
});
