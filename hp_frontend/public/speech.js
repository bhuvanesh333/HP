// AudioWorklet runs at 16 kHz. Only send complete utterances to the UI.
class SpeechProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = false;
    this.port.onmessage = ({data}) => {
      this.enabled = data;
      this.reset();
    };
    this.reset();
  }
  reset() {
    this.frames = [];
    this.count = this.quiet = this.voiced = 0;
    this.active = false;
  }
  process(inputs) {
    const frame = inputs[0]?.[0];
    if (!this.enabled || !frame) return true;
    const n = frame.length;
    let power = 0;
    for (const x of frame) power += x*x;
    const loud = Math.sqrt(power/n) > (this.active ? .009 : .016);
    this.frames.push(frame.slice());
    this.count += n;
    if (!this.active) {
      // Keep 400 ms of lead-in so the first syllable isn't clipped.
      while (this.count > 6400) this.count -= this.frames.shift().length;
      this.voiced = Math.max(0, this.voiced + (loud ? n : -n));
      if (this.voiced >= 1600) {
        this.active = true;
        this.port.postMessage('speech');
      }
    } else {
      this.quiet = loud ? 0 : this.quiet+n;
      if (loud) this.voiced += n;
      if (this.quiet >= 16000 || this.count >= 29*16000) {
        if (this.voiced >= 3200) {
          this.enabled = false;
          const samples = new Int16Array(this.count);
          let i = 0;
          for (const chunk of this.frames) {
            for (const x of chunk) samples[i++] = Math.max(-1,Math.min(1,x))*32767;
          }
          this.port.postMessage(samples.buffer,[samples.buffer]);
        } else this.port.postMessage('silence');
        this.reset();
      }
    }
    return true;
  }
}
registerProcessor('speech',SpeechProcessor);
