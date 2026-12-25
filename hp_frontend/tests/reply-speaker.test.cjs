const assert=require('node:assert/strict');
const {test}=require('node:test');
const ts=require('typescript');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync('src/app/core/reply-speaker.ts','utf8');
const output=ts.transpile(source,{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022});
const device={kind:'audiooutput',deviceId:'new',label:'pTron BT Speaker Stereo'};
function setup(){
  const context={exports:{}, Blob,localStorage:{getItem(){return ''},setItem(){}},
    navigator:{mediaDevices:{enumerateDevices:async()=>[device]}},setTimeout:fn=>fn()};
  vm.runInNewContext(output,context);
  return context.exports;
}
test('deduplicates concurrent routing requests',async()=>{
  const {ReplySpeaker}=setup();
  const speaker=new ReplySpeaker();
  speaker.select('new',device.label);
  let calls=0;
  const player={async setSinkId(id){calls++; this.sinkId=id;}};
  await Promise.all([speaker.route(player),speaker.route(player)]);
  assert.equal(calls,1);
  assert.equal(player.sinkId,'new');
});
test('reconnect recovers changed ID and retries',async()=>{
  const {ReplySpeaker}=setup();
  const speaker=new ReplySpeaker();
  speaker.select('old',device.label);
  const player={async setSinkId(id){
    if(id==='old')throw {name:'NotFoundError'};
    this.sinkId=id;
  }};
  await speaker.route(player);
  assert.equal(player.sinkId,'new');
});
test('permission failures are explicit, default output works without sink support',async()=>{
  const {ReplySpeaker,testTone}=setup();
  const speaker=new ReplySpeaker();
  speaker.select('new',device.label);
  await assert.rejects(speaker.route({async setSinkId(){throw {name:'NotAllowedError'}}}),/denied/);
  speaker.select('default','Default');
  await speaker.route({});
  const wav=Buffer.from(await testTone().arrayBuffer());
  assert.equal(wav.toString('ascii',0,4),'RIFF');
  assert.equal(wav.readUInt32LE(40),wav.length-44);
});
