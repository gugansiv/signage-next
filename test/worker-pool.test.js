import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workerPool} from '../lib/worker-pool.js';
test('Worker DB preserves parameters and reserves a single transaction connection',async()=>{
  const events = [];
  const client = {unsafe:async(q,args)=>{events.push([q,args]);return [{value:1}]},release:()=>events.push('released')};
  const db=workerPool('test',(_,opts)=>{
    assert.equal(opts.ssl,true);
    assert.equal(opts.prepare,false);
    return {reserve:async()=>client,end:()=>events.push('ended')};
  });
  const conn=await db.connect();
  await conn.query('BEGIN');
  assert.equal((await conn.query('select $1',[1])).rows[0].value,1);
  await conn.query('COMMIT');
  conn.release();
  await db.end();
  assert.deepEqual(events,[['BEGIN',[]],['select $1',[1]],['COMMIT',[]],'released','ended']);
});
