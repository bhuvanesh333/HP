const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');

function setup(send){
  const timers=new Set();
  const source=fs.readFileSync('src/app/core/talking-reporter.ts','utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const context={exports:{},setInterval:callback=>{timers.add(callback);return callback;},clearInterval:timer=>timers.delete(timer)};
  vm.runInNewContext(compiled,context);
  return {reporter:new context.exports.TalkingReporter(send),timers};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('reports start, heartbeats and stop; repeated events do not create timers',async()=>{
  const calls=[];
  const {reporter,timers}=setup(async(...args)=>calls.push(args));
  reporter.setTalking(true);reporter.setTalking(true);
  await tick();assert.deepEqual(calls,[[1,1]]);assert.equal(timers.size,1);
  for(const heartbeat of timers)heartbeat();
  await tick();assert.deepEqual(calls,[[1,1],[1,2]]);
  reporter.setTalking(false);await tick();
  assert.deepEqual(calls.at(-1),[0,3]);assert.equal(timers.size,0);
  reporter.destroy();
});

test('sends stop after an in-flight start, and coalesces stale pending heartbeats',async()=>{
  const calls=[];let release;
  const {reporter,timers}=setup((...args)=>{
    calls.push(args);
    return calls.length===1?new Promise(resolve=>{release=resolve;}):Promise.resolve();
  });
  reporter.setTalking(true);
  for(const heartbeat of timers){heartbeat();heartbeat();}
  reporter.setTalking(false);
  assert.deepEqual(calls,[[1,1]]);
  release();await tick();
  assert.deepEqual(calls,[[1,1],[0,2]]);
  reporter.destroy();
});

test('retries a failed start on the heartbeat and sends stop on destroy',async()=>{
  const calls=[];
  const {reporter,timers}=setup(async(...args)=>{calls.push(args);if(calls.length===1)throw new Error('offline');});
  reporter.setTalking(true);await tick();
  for(const heartbeat of timers)heartbeat();
  await tick();assert.deepEqual(calls,[[1,1],[1,2]]);
  reporter.destroy();await tick();
  assert.deepEqual(calls.at(-1),[0,3]);assert.equal(timers.size,0);
});
