import { Component, ElementRef, HostListener, OnDestroy, inject, signal, viewChild, viewChildren, effect } from '@angular/core';
import { BackgroundMusic } from '../core/background-music';
import { ChatStore } from '../core/chat-store';
import { JoinPhones } from './join-phones';
import { Catalogue, HorcruxGame, ICONS } from './horcrux-game';

interface Step {status:string;completed_at:string|null}
interface Team {house:string;challenge_1:Step;challenge_2:Step&{released:boolean};challenge_3:Step&{found:string[];killed:string[]}}
type Announcement =
  | {kind:'reply'; text:string; house:string|null}
  | {kind:'completion'; house:string; challenge:number}
  | {kind:'release'; house:string}
  | {kind:'horcrux'; house:string; name:string; found:string[]};
interface Feed {cursor:number;nearby?:boolean;joining?:boolean;events:(Announcement|{kind:'clear';houses?:string[]})[]}

const scenes=['spire','moonwater','northern-lights'].map(name=>'video/'+name+'.mp4');

// Break long replies at word boundaries so the audience never needs to scroll.
function pages(text:string){
  const result:string[]=[];
  let line='';
  for(const word of text.trim().split(/\s+/)){
    if(line && line.length+word.length>145){result.push(line);line='';}
    const letters=Array.from(word);
    while(letters.length>145)result.push(letters.splice(0,145).join(''));
    line=(line+' '+letters.join('')).trim();
  }
  if(line)result.push(line);
  return result;
}

@Component({
  selector:'app-display',
  imports:[HorcruxGame,JoinPhones],
  templateUrl:'./display.html',
  styleUrl:'./display.scss',
})
export class Display implements OnDestroy {
  readonly groups=signal<Team[]>([]);
  /** The progress board opens only from its button. */
  readonly board=signal(false);
  /** How many challenges back each house card is showing. */
  readonly back=signal<Record<string,number>>({});
  readonly icons=ICONS;
  readonly catalogue=signal<Catalogue>({horcruxes:[],weapons:[]});
  readonly game=signal<Team|null>(null);
  readonly pinHouse=signal('');
  readonly pinError=signal('');
  readonly pinBusy=signal(false);
  private refreshAt=0;

  async refreshGroups(){
    this.refreshAt=Date.now()+4000;
    try{
      const groups=await this.store.request<Team[]>('GET','/chat/treasure-hunt/progress',undefined,5000);
      if(!this.destroyed)this.groups.set(groups);
    }catch{/* Keep the last known progress. The next poll tries again. */}
  }

  openBoard(){
    this.back.set({});
    this.board.set(true);
    void this.refreshGroups();
    void this.loadCatalogue();
  }

  private async loadCatalogue(){
    if(this.catalogue().horcruxes.length)return;
    try{this.catalogue.set(await this.store.request<Catalogue>('GET','/chat/treasure-hunt/horcruxes',undefined,5000));}
    catch{/* Loaded again when the board opens or a Horcrux is found. */}
  }

  ongoing(team:Team){return team.challenge_3.status!=='locked'?3:team.challenge_2.status!=='locked'?2:1;}
  shown(team:Team){return Math.max(1,this.ongoing(team)-(this.back()[team.house]??0));}
  turn(house:string,step:number){this.back.update(all=>({...all,[house]:step<0?0:(all[house]??0)+step}));}

  /** The first house to destroy all seven. */
  winner(){
    return this.groups().filter(team=>team.challenge_3.completed_at)
      .sort((a,b)=>a.challenge_3.completed_at!.localeCompare(b.challenge_3.completed_at!))[0]?.house;
  }

  released(house:string){return !!this.groups().find(team=>team.house===house)?.challenge_2.released;}

  finishGame(){this.game.set(null);void this.refreshGroups();}

  openPin(house:string){this.pinError.set('');this.pinHouse.set(house);}

  async submitPin(input:HTMLInputElement){
    const house=this.pinHouse();
    if(this.pinBusy()||!house)return;
    this.pinBusy.set(true);
    this.pinError.set('');
    try{
      await this.store.request('POST','/chat/treasure-hunt/socks/'+house,{number:input.value.trim()},8000);
      this.pinHouse.set('');
      this.board.set(false); // The Join QR takes its place.
      void this.refreshGroups();
    }catch(error:any){
      this.pinError.set(error.status===422?'Enter all four digits.':error.error?.error?.message||'Could not check the number. Try again.');
      input.value='';
      input.focus();
    }finally{this.pinBusy.set(false);}
  }

  readonly store=inject(ChatStore);
  readonly clips=signal(scenes);
  readonly active=signal(0);
  readonly visible=signal(0);
  readonly controls=signal(true);
  readonly muted=signal(true);
  readonly musicOn=signal(false);
  private music=new BackgroundMusic();
  readonly fullscreen=signal(!!document.fullscreenElement);
  readonly offline=signal(false);
  readonly nearby=signal(false);
  /** A house is adding phones with the Join QR on this screen. */
  readonly joining=signal(false);
  readonly videoError=signal(false);
  readonly notice=signal('');
  readonly current=signal<Announcement|null>(null);
  readonly sparks=Array.from({length:64},(_,i)=>({
    angle:i*137.508+'deg',distance:(21+(i*17)%43)+'vmin',delay:(i%9)*.045+'s'
  }));
  readonly ticks=Array.from({length:48},(_,i)=>i);
  private pinInput=viewChild<ElementRef<HTMLInputElement>>('pin');
  private videos=viewChildren<ElementRef<HTMLVideoElement>>('scene');
  private audio?:AudioContext;
  private failed=new Set<number>();
  private cursor?:number;
  private pollTimer?:ReturnType<typeof setTimeout>;
  private controlsTimer?:ReturnType<typeof setTimeout>;
  private slideTimer?:ReturnType<typeof setTimeout>;
  private queue:Announcement[]=[];
  private destroyed=false;

  constructor(){
    effect(()=>this.pinInput()?.nativeElement.focus());
    this.watchSpeech();
    this.showControls();
    void this.poll();
  }

  private speech?:WebSocket;
  private retrySpeech?:ReturnType<typeof setTimeout>;
  private resumeMusic?:ReturnType<typeof setTimeout>;

  private watchSpeech(){
    const socket=this.speech=this.store.openSpeechMonitor();
    socket.onmessage=event=>{
      if(this.destroyed)return;
      clearTimeout(this.resumeMusic);
      this.resumeMusic=undefined;
      if(event.data==='1')this.music.setReplyPlaying(true);
      else this.resumeMusic=setTimeout(()=>this.music.setReplyPlaying(false),350);
    };
    socket.onclose=()=>{
      if(this.destroyed)return;
      this.resumeMusic??=setTimeout(()=>this.music.setReplyPlaying(false),5000);
      this.retrySpeech=setTimeout(()=>this.watchSpeech(),1500);
    };
  }

  private async poll(){
    const query=this.cursor===undefined?'':'?after='+this.cursor;
    try{
      const feed=await this.store.request<Feed>('GET','/display/events'+query,undefined,5000);
      if(this.destroyed)return;
      this.offline.set(false);
      this.nearby.set(feed.nearby===true);
      this.joining.set(feed.joining===true);
      this.cursor=feed.cursor;
      if(this.board()&&Date.now()>this.refreshAt)void this.refreshGroups();
      for(const event of feed.events){
        if(event.kind==='clear'){
          // Without a list, every house restarted. Otherwise leave the other houses alone.
          const affects=(house:string)=>!event.houses||event.houses.includes(house);
          const drop=(item:Announcement)=>item.kind==='reply'?!event.houses:affects(item.house);
          this.back.update(all=>Object.fromEntries(Object.entries(all).filter(([house])=>!affects(house))));
          if(this.game()&&affects(this.game()!.house))this.game.set(null);
          if(affects(this.pinHouse()))this.pinHouse.set('');
          void this.refreshGroups();
          this.queue=this.queue.filter(item=>!drop(item));
          if(this.current()&&drop(this.current()!))this.nextSlide();
        }else if(event.kind!=='reply'){
          this.back.update(all=>({...all,[event.house]:0}));
          if(event.kind==='horcrux')void this.loadCatalogue();
          if(event.kind==='release')this.board.set(false);
          void this.refreshGroups();
          // Celebrate immediately, even when the previous hint is still on screen.
          // A newer find already lists the earlier ones.
          const stale=(item:Announcement|null)=>event.kind==='horcrux'&&item?.kind==='horcrux'&&item.house===event.house;
          this.queue=this.queue.filter(item=>item.kind!=='reply'&&!stale(item));
          this.queue.push(event);
          if(!this.current()||this.current()!.kind==='reply'||stale(this.current()))this.nextSlide();
        }else{
          // Keep captions in sync with the latest spoken reply, even if the
          // operator skips the rest of a long answer on the chat screen.
          if(this.current()?.kind==='reply'){
            this.queue=[];
            this.current.set(null);
          }
          this.queue.push(...pages(event.text).map(text=>({...event,text})));
          if(!this.current())this.nextSlide();
        }
      }
    }catch(error:any){
      if(this.destroyed)return;
      this.nearby.set(false);
      if(error.status===401){this.store.logout();return;}
      this.offline.set(true);
    }
    if(!this.destroyed)this.pollTimer=setTimeout(()=>void this.poll(),this.offline()?2500:650);
  }

  private nextSlide(){
    clearTimeout(this.slideTimer);
    const slide=this.queue.shift()??null;
    this.current.set(slide);
    if(!slide)return;
    if(slide.kind!=='reply')this.chime();
    const ms=slide.kind!=='reply'?5500:Math.max(5200,1500+slide.text.length*66);
    this.slideTimer=setTimeout(()=>this.nextSlide(),ms);
  }

  advance(index:number,failed=false){
    if(failed)this.failed.add(index);
    if(index!==this.active())return;
    const players=this.videos();
    for(let step=1;step<=players.length;step++){
      const next=(index+step)%players.length;
      if(this.failed.has(next))continue;
      this.active.set(next);
      const player=players[next].nativeElement;
      player.currentTime=0;
      void player.play().catch(error=>{
        if(error.name==='NotAllowedError')this.videoError.set(true);
        else if(error.name!=='AbortError'&&player.isConnected)this.advance(next,true);
      });
      return;
    }
    this.videoError.set(true);
  }

  chooseVideos(input:HTMLInputElement){
    const files=Array.from(input.files??[]);
    input.value='';
    if(files.length)this.setClips(files.map(file=>URL.createObjectURL(file)));
  }

  setClips(list=scenes){
    if(list===this.clips()){
      this.failed.clear();
      this.videoError.set(false);
      this.advance(this.active());
      return;
    }
    this.releaseClips();
    this.failed.clear();
    this.videoError.set(false);
    this.active.set(0);
    this.visible.set(0);
    this.clips.set(list);
  }

  private releaseClips(){
    for(const url of this.clips())if(url.startsWith('blob:'))URL.revokeObjectURL(url);
  }

  @HostListener('document:pointermove')
  @HostListener('document:keydown')
  @HostListener('document:pointerdown')
  showControls(){
    this.controls.set(true);
    clearTimeout(this.controlsTimer);
    this.controlsTimer=setTimeout(()=>this.controls.set(false),3800);
  }

  @HostListener('document:fullscreenchange')
  updateFullscreen(){this.fullscreen.set(!!document.fullscreenElement);}

  async toggleFullscreen(){
    this.notice.set('');
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{this.notice.set('Use the browser fullscreen menu.');}
  }

  async toggleMusic(){
    this.notice.set('');
    const enabled=!this.musicOn();
    this.musicOn.set(enabled);
    this.music.setEnabled(enabled);
    if(enabled && !(await this.music.start()) && !this.destroyed && this.musicOn()){
      this.musicOn.set(false);
      this.music.setEnabled(false);
      this.notice.set('Could not play background music. Check browser audio permissions and try again.');
    }
  }

  async toggleSound(){
    this.notice.set('');
    try{
      this.audio??=new AudioContext();
      if(this.muted()){
        await this.audio.resume();
        this.muted.set(false);
        this.chime(true);
      }else{
        this.muted.set(true);
        await this.audio.close();
        this.audio=undefined;
      }
    }catch{this.notice.set('Allow sound in this browser and try again.');}
  }

  private chime(preview=false){
    if(!this.audio||this.muted())return;
    const ctx=this.audio;
    const notes=preview?[784]:[392,493.88,587.33,784,987.77,1174.66,1568];
    notes.forEach((frequency,i)=>{
      const start=ctx.currentTime+i*.115;
      for(const harmonic of [1,2.01]){
        const bell=ctx.createOscillator();
        const gain=ctx.createGain();
        bell.frequency.value=frequency*harmonic;
        gain.gain.setValueAtTime(0,start);
        gain.gain.linearRampToValueAtTime(.13/(harmonic**2),start+.012);
        gain.gain.exponentialRampToValueAtTime(.0001,start+2.4/harmonic);
        bell.connect(gain).connect(ctx.destination);
        bell.start(start);
        bell.stop(start+2.5);
      }
    });
  }

  ngOnDestroy(){
    this.destroyed=true;
    clearTimeout(this.retrySpeech);
    clearTimeout(this.resumeMusic);
    this.speech?.close();
    this.music.destroy();
    clearTimeout(this.pollTimer);
    clearTimeout(this.controlsTimer);
    clearTimeout(this.slideTimer);
    this.releaseClips();
    void this.audio?.close();
  }
}
