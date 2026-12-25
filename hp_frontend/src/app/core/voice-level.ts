// Decode independently so playback keeps its selected Bluetooth output and timing.
export class VoiceLevel {
  private socket?:WebSocket;
  private timer?:ReturnType<typeof setInterval>;
  private player?:HTMLAudioElement;
  private cache=new Map<string,Promise<AudioBuffer>>();
  private generation=0;
  constructor(private connect:()=>WebSocket, private warn:()=>void){}

  prepare(url:string,blob?:Blob){
    if(!url||this.cache.has(url))return;
    // Limit retained audio to the most recent clips, even in long chat sessions.
    if(this.cache.size>=3)this.cache.delete(this.cache.keys().next().value!);
    const bytes=blob?blob.arrayBuffer():fetch(url).then(r=>r.arrayBuffer());
    const pcm=bytes.then(data=>new OfflineAudioContext(1,1,12000).decodeAudioData(data));
    this.cache.set(url,pcm);
    void pcm.catch(()=>{if(this.cache.get(url)===pcm)this.cache.delete(url);});
  }

  follow(player?:HTMLAudioElement){
    if(player===this.player)return;
    this.stop();
    if(!player)return;
    const generation=this.generation;
    this.player=player;
    const url=player.currentSrc||player.src;
    this.prepare(url);
    let buffer:AudioBuffer|undefined;
    let retryAt=0;
    const preview=new Map<number,{level:number;pitch:number}>();
    let lastGain=-1;
    const tick=()=>{
      if(this.generation!==generation)return;
      if(!this.socket||this.socket.readyState===WebSocket.CLOSED){
        if(performance.now()<retryAt)return;
        retryAt=performance.now()+250;
        const socket=this.socket=this.connect();
        socket.addEventListener('open',tick,{once:true});
        return;
      }
      if(!buffer||this.socket.readyState!==WebSocket.OPEN||this.socket.bufferedAmount>512)return;
      const gain=player.muted||player.paused||player.ended||player.seeking?0:player.volume;
      const time=player.currentTime+lipLead()*player.playbackRate/1000;
      const clip=buffer;
      const position=(t:number)=>player.loop?(t+clip.duration)%clip.duration:t;
      const sample=analyse(clip,position(time),gain);
      // Reuse adjacent 25 ms analysis windows for the rolling two-second preview.
      if(gain!==lastGain||preview.size>240){preview.clear();lastGain=gain;}
      const future:number[]=[],pitches:number[]=[];
      for(let i=1;i<=40;i++){
        const frame=Math.round(position(time+i*0.05*player.playbackRate)*40);
        let value=preview.get(frame);
        if(!value){
          value=analyse(clip,frame/40,gain);
          preview.set(frame,value);
        }
        future.push(value.level);
        pitches.push(value.pitch);
      }
      this.socket.send(JSON.stringify({...sample,future,pitches}));
    };
    tick();
    this.timer=setInterval(tick,25);
    this.cache.get(url)!.then(decoded=>{
      if(this.generation!==generation)return;
      buffer=decoded;
      tick();
    }).catch(()=>{if(this.generation===generation){this.stop();this.warn();}});
  }
  stop(){
    this.generation++;
    clearInterval(this.timer);
    this.timer=undefined;
    this.player=undefined;
    this.socket?.close();
    this.socket=undefined;
  }
}

export function lipLead(){
  const ms=Number(localStorage.getItem('hat-lip-lead')??40);
  return Number.isFinite(ms)?Math.max(-250,Math.min(250,ms)):40;
}

export function analyse(buffer:AudioBuffer,time:number,gain:number){
  const rate=buffer.sampleRate;
  const start=Math.floor(time*rate);
  const n=Math.min(Math.floor(rate*0.045),buffer.length-start);
  if(start<0||!gain||n<rate*0.02)return {level:0,pitch:0};
  let energy=0;
  let samples=buffer.getChannelData(0);
  for(let ch=0;ch<buffer.numberOfChannels;ch++){
    const data=buffer.getChannelData(ch);
    let sum=0;
    for(let i=start;i<start+n;i++)sum+=data[i]*data[i];
    if(sum>energy){energy=sum;samples=data;}
  }
  const db=20*Math.log10(gain*Math.sqrt(energy/n));
  const level=Math.round(Math.max(0,Math.min(100,(db+54)*100/54)));
  if(!level)return {level,pitch:0};
  // Normalized autocorrelation across speech fundamentals, 70 to 600 Hz.
  let best=0.55,pitch=0;
  for(let lag=Math.ceil(rate/600);lag<=Math.min(n/2,rate/70);lag++){
    let cross=0,power=0;
    for(let j=start+lag;j<start+n;j++){
      const a=samples[j],b=samples[j-lag];
      cross+=a*b;
      power+=a*a+b*b;
    }
    const score=2*cross/power;
    if(score>best){
      best=score;
      pitch=Math.round(rate/lag);
    }
    if(best>0.9&&score<best-0.02)break;
  }
  return {level,pitch};
}
