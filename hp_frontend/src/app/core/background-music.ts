export class BackgroundMusic {
  private audio?:HTMLAudioElement;
  private context?:AudioContext;
  private volume?:GainNode;
  private starting?:Promise<boolean>;
  private enabled=true;
  private replyPlaying=false;
  private destroyed=false;

  start():Promise<boolean>{
    if(!this.enabled||this.destroyed)return Promise.resolve(true);
    this.starting??=this.play().finally(()=>{this.starting=undefined;});
    return this.starting;
  }

  private async play():Promise<boolean>{
    try{
      if(!this.audio){
        this.context=new AudioContext();
        this.audio=new Audio(new URL('audio/background-theme.mp3',document.baseURI).href);
        this.audio.loop=true;this.audio.preload='auto';
        this.volume=this.context.createGain();
        this.volume.gain.value=this.replyPlaying?0:.2;
        this.context.createMediaElementSource(this.audio).connect(this.volume);
        this.volume.connect(this.context.destination);
      }
      if(this.context?.state==='suspended')await this.context.resume();
      if(this.enabled&&!this.destroyed&&this.audio.paused)await this.audio.play();
      if(!this.enabled||this.destroyed)this.audio.pause();
      return true;
    }catch{return !this.enabled||this.destroyed;}
  }

  setEnabled(enabled:boolean){
    this.enabled=enabled;
    if(!enabled)this.audio?.pause();
  }

  setReplyPlaying(playing:boolean){
    if(this.replyPlaying===playing)return;
    this.replyPlaying=playing;
    if(!this.context||!this.volume)return;
    const now=this.context.currentTime;
    const gain=this.volume.gain;
    const current=gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current,now);
    gain.linearRampToValueAtTime(playing?0:.2,now+(playing ? 0.35 : 1.8));
  }

  destroy(){
    this.destroyed=true;this.audio?.pause();
    this.audio?.removeAttribute('src');this.audio?.load();
    if(this.context)void this.context.close().catch(()=>{});
  }
}
