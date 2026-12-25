const assert = require('node:assert/strict');
const events = [];
global.AudioWorkletProcessor = class {
  port = {postMessage: value => events.push(value)};
};
let Speech;
global.registerProcessor = (_, type) => Speech = type;
require('../public/speech.js');
const node = new Speech();
const enable = data => node.port.onmessage({data});
function feed(value, count){
  while(count--)node.process([[new Float32Array(128).fill(value)]]);
}
enable(true);
feed(0,500);
feed(.4,5);
feed(0,200);
assert.deepEqual(events,[]);
feed(.3,60);
feed(0,80);
feed(.2,60);
feed(0,124);
assert.deepEqual(events,['speech']);
feed(0,1);
assert(events[1] instanceof ArrayBuffer);
assert(events[1].byteLength <= 960000);
feed(.4,80);
feed(0,200);
assert.equal(events.length,2);
enable(true);
feed(.4,40);
enable(false);
feed(0,150);
assert.equal(events.length,3);
enable(true);
feed(.4,4000);
assert(events[4].byteLength <= 960000);
console.log('Speech boundaries, short pauses, playback mute and duration limit passed');
