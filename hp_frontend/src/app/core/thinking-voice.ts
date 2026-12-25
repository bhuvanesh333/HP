import { ReplySpeaker } from './reply-speaker';

/** One preloaded clip shared by all chat modes. */
export class ThinkingVoice {
  readonly player=new Audio();
  private timer?:ReturnType<typeof setTimeout>;
  private generation=0;

  constructor(private speaker:ReplySpeaker, private report:(playing:boolean)=>void){
    this.player.preload='auto';
    this.player.loop=true;
    this.player.volume=.78;
    this.player.onplaying=()=>{if(!this.player.paused)this.report(true);};
    this.player.onwaiting=()=>this.report(false);
    this.player.onerror=()=>this.report(false);
    this.player.src='audio/hat-thinking.mp3';
  }

  start(){
    const turn=++this.generation;
    // Avoid a clipped syllable for replies that are ready almost immediately.
    this.timer=setTimeout(async()=>{
      try{
        await this.speaker.route(this.player);
        if(turn!==this.generation)return;
        this.player.currentTime=0;
        await this.player.play();
      }catch{
        // A blocked preview should never prevent the real reply from playing.
        if(turn===this.generation)this.stop();
      }
    },300);
  }

  stop(){
    ++this.generation;
    clearTimeout(this.timer);
    this.player.pause();
    this.report(false);
  }

  destroy(){
    this.stop();
    this.player.removeAttribute('src');
    this.player.load();
  }
}
