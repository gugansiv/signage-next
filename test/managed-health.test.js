import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkDatabase} from '../worker/readiness.js';
test('managed readiness requires a real query',async()=>{
 let count=0;
 assert.equal(await checkDatabase(null,async()=>{count++},true),'ready');
 assert.equal(count,1);
 assert.equal(await checkDatabase(null,async()=>{throw Error('42501')},true),'schema-or-grants');
});
