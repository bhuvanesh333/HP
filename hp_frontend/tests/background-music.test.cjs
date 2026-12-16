const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');

function setup(){
 const events=[],players=[],contexts=[];
 class Audio {
  paused=true;
  constructor(src){this.src=src;players.push(this);}
  async play(){this.paused=false;events.push(['play']);}
  pause(){this.paused=true;events.push(['pause']);}
  removeAttribute(){this.src='';}
  load(){}
 }
 class AudioContext {
  state='suspended';currentTime=10;
  constructor(){contexts.push(this);}
  async resume(){this.state='running';}
  createGain(){
   const gain={value:1,
    cancelScheduledValues:time=>events.push(['cancel',time]),
    setValueAtTime:(value,time)=>{gain.value=value;events.push(['hold',value,time]);},
    linearRampToValueAtTime:(value,time)=>events.push(['ramp',value,time]),
   };
   this.gain=gain;
   return {gain,connect(){}};
  }
  createMediaElementSource(){return {connect(){}};}
  async close(){this.state='closed';}
 }
 const source=fs.readFileSync('src/app/core/background-music.ts','utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const context={exports:{},Audio,AudioContext,URL,document:{baseURI:'https://example.test/chat/'}};
 vm.runInNewContext(compiled,context);
 return {music:new context.exports.BackgroundMusic(),events,players,contexts};
}

test('music loops and smoothly fades out for a reply and back in afterwards',async()=>{
 const {music,events,players,contexts}=setup();
 assert.equal(await music.start(),true);
 assert.equal(players[0].loop,true);
 assert.equal(players[0].paused,false);
 assert.equal(contexts[0].gain.value,.2);
 music.setReplyPlaying(true);
 assert.deepEqual(events.at(-1),['ramp',0,10.7]);
 // Simulate the current volume halfway through a fade, then reverse it.
 contexts[0].gain.value=.08;contexts[0].currentTime=10.4;
 music.setReplyPlaying(false);
 assert.deepEqual(events.at(-2),['hold',.08,10.4]);
 assert.deepEqual(events.at(-1).slice(0,2),['ramp',.2]);
 assert.ok(Math.abs(events.at(-1)[2]-12.2)<1e-9);
 await music.start();assert.equal(players.length,1);
 music.destroy();assert.equal(players[0].paused,true);assert.equal(contexts[0].state,'closed');
});

test('disabling music prevents startup, and enabling during a reply starts silent',async()=>{
 const {music,players,contexts}=setup();
 music.setEnabled(false);await music.start();assert.equal(players.length,0);
 music.setReplyPlaying(true);music.setEnabled(true);await music.start();
 assert.equal(contexts[0].gain.value,0);
 music.setEnabled(false);assert.equal(players[0].paused,true);
 music.destroy();await music.start();assert.equal(players.length,1);
});

test('disabling during startup prevents delayed playback',async()=>{
 const {music,players}=setup();
 const starting=music.start();
 music.setEnabled(false);await starting;
 assert.equal(players[0].paused,true);
 music.destroy();
});
