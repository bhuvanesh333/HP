import { Component, computed, inject, signal, viewChildren, ElementRef, HostListener, OnDestroy } from '@angular/core';
import { ReactiveFormsModule, FormControl } from '@angular/forms';
import { ChatStore } from '../core/chat-store';
import { appendCeremony } from '../core/ceremony-audio';
import { BackgroundMusic } from '../core/background-music';
import { DeviceLink } from '../core/device-link';

interface Person { id:string; name:string; house:string; }
type ChallengeEdit='in_progress'|'completed';
interface HuntProgress {
  house:string; active_challenge_id:string|null;
  challenge_1:{status:'locked'|'in_progress'|'completed';completed_at:string|null;spell_attempt_count:number};
  challenge_2:{status:string;completed_at:string|null};
}
interface AudioReply { response:string; audio_id:string|null; participant?:Person|null; needs_clarification?:boolean; treasure_hunt?:HuntProgress|null; }
type ChatMode='group_selection'|'free_talk'|'treasure_hunt';
interface Exchange extends Omit<AudioReply,'participant'> { id:string; participant:string; assignedPerson?:Person|null; mode:ChatMode; url?:string; downloadName?:string; }

@Component({selector:'app-chat',imports:[ReactiveFormsModule],providers:[DeviceLink],template:`
<main class="chat-page">
<header class="session-actions">
  <div class="school-brand"><span class="school-crest" aria-hidden="true">H</span><div><span class="school-name">Hogwarts</span><span class="school-motto">School of Witchcraft &amp; Wizardry</span></div></div>
  <button class="text-link sign-out" (click)="store.logout()">Sign out <span aria-hidden="true">↗</span></button>
</header>
<div class="page-heading"><div class="heading-copy"><p class="eyebrow">The enchanted common room</p><h1>The Sorting Hat</h1><p class="hero-description">A thousand stories beneath the brim. Yours is next.</p></div>
<details class="chat-settings"><summary>Settings</summary>
<a href="/display" target="_blank" rel="opener">Open projector display ↗</a>
<label for="chat-mode">Chat mode</label><select id="chat-mode" [value]="mode()" [disabled]="busy()||saving()" (change)="changeMode($event)">
@for(option of modes;track option.value){<option [value]="option.value" [selected]="option.value===mode()">{{option.label}}</option>}
</select>
<label class="autoplay-option"><input type="checkbox" [checked]="audioEnabled()" [disabled]="busy()" (change)="changeAudioEnabled($event)"> ElevenLabs voice</label>
<p class="muted">Turn off for text replies with no ElevenLabs API calls.</p>
<label class="autoplay-option"><input type="checkbox" [disabled]="!audioEnabled()" [checked]="autoplay()" (change)="changeAutoplay($event)"> Autoplay audio replies</label>
<label class="autoplay-option"><input type="checkbox" [checked]="musicEnabled()" (change)="changeMusic($event)"> Background music</label>
@if(device.status();as deviceStatus){
@if(deviceStatus.enabled){
<p class="muted" role="status">NodeMCU: {{deviceStatus.connected?'Connected':'Waiting for connection'}} · talking={{deviceStatus.talking}}</p>
@if(deviceStatus.last_message){<p class="muted">NodeMCU message: {{deviceStatus.last_message}}</p>}
}
}
@if(musicBlocked()){
<p class="muted" role="status">Background music could not start.</p>
<button (click)="startMusic()">Play background music</button>
}
</details></div>
<div class="house-ribbon" aria-label="Hogwarts houses">
<span class="gryffindor"><i aria-hidden="true">G</i> Gryffindor</span><span class="slytherin"><i aria-hidden="true">S</i> Slytherin</span><span class="ravenclaw"><i aria-hidden="true">R</i> Ravenclaw</span><span class="hufflepuff"><i aria-hidden="true">H</i> Hufflepuff</span>
</div>
<section class="chat" aria-label="Audio chat">
<div class="chamber-toolbar"><span class="mode-indicator"><span aria-hidden="true">✦</span> {{mode()==='group_selection'?'The sorting ceremony':mode()==='treasure_hunt'?'The treasure hunt':'A word with the hat'}}</span>
@if(mode()==='free_talk'){
<button class="visitor-button" [disabled]="busy()||saving()" (click)="newVisitor()"><span aria-hidden="true">↻</span> New visitor</button>
}
@if(mode()==='treasure_hunt'){
<button class="visitor-button" [disabled]="busy()||saving()" (click)="newTeam()"><span aria-hidden="true">↻</span> New team</button>
}
</div>
<div class="messages" aria-live="polite" [attr.aria-busy]="busy()">
@for(entry of visibleExchanges();track entry.id){
<p class="user-message">{{entry.participant}}</p>
<article class="audio-reply">
<span class="reply-author"><span aria-hidden="true">✦</span> The Sorting Hat</span>
@if(entry.url){
<audio #replyAudio controls preload="auto" [src]="entry.url" aria-label="Audio reply" (canplay)="playReceivedAudio($event)" (play)="onAudioPlay($event)" (playing)="onAudioPlaying($event)" (waiting)="onAudioWaiting($event)" (seeking)="onAudioWaiting($event)" (pause)="onAudioWaiting($event)" (ended)="onAudioWaiting($event)" (error)="onAudioWaiting($event)"></audio>
@if(blockedAudio()===entry.url){<p class="muted" role="status">Autoplay was blocked. Press Play to listen.</p>}
<a [href]="entry.url" [download]="entry.downloadName||entry.audio_id">Download audio</a>
} @else if(entry.audio_id) {
<button [disabled]="busy()" (click)="loadAudio(entry)">Load audio</button>
}
@if(entry.audio_id){
<details><summary>Read reply</summary><p>{{entry.response}}</p></details>
} @else {<p class="text-reply">{{entry.response}}</p>}
</article>
} @empty {
<div class="empty-chat">
<div class="hat-illustration"><span class="hat-spark spark-one" aria-hidden="true">✧</span><img src="images/sorting-hat.svg" alt="An old, enchanted Sorting Hat" width="220" height="190"><span class="hat-spark spark-two" aria-hidden="true">✦</span></div>
<p class="eyebrow">Come closer, young wizard</p><h2>The hat is listening.</h2>
<p>{{mode()==='group_selection'?'Tell me your name, and let us discover where you belong.':mode()==='treasure_hunt'?'Tell me your house and where you are stuck. I will give you a small hint.':'Say hello. The hat has a few mischievous questions for you.'}}</p>
<span class="empty-flourish" aria-hidden="true">──── ✧ ────</span>
</div>
}
@if(busy()){<p class="muted" role="status">{{audioEnabled()?'Creating audio…':'Creating reply…'}}</p>}
</div>
<form class="composer" (submit)="$event.preventDefault();send()">
<label class="composer-label" for="wizard-message">Your words, a little magic.</label>
<div class="composer-input"><textarea id="wizard-message" aria-label="Message" [formControl]="message" maxlength="4000" rows="2" placeholder="Speak your mind, young wizard…" (keydown.enter)="onEnter($event)"></textarea>
<button class="primary" type="submit" [disabled]="busy()||saving()||!message.value.trim()">Send <span aria-hidden="true">✧</span></button></div>
<p class="composer-hint">Enter to send <span aria-hidden="true">·</span> Shift + Enter for a new line</p>
</form>
@if(mode()==='treasure_hunt'){
<section class="group-table" aria-label="Treasure hunt progress">
<div class="hunt-heading">
<h2>Challenge progress</h2>
<button [disabled]="busy()||saving()||huntLoading()||!!editingTeam()" (click)="saveChallenge('all','restart')">Restart Challenge 1 for all</button>
</div>
<p class="muted">Tell the hat your house once. Then just say the spell to finish Challenge 1. Choose New team when another team visits.</p>
@if(huntNotice()){<p role="status">{{huntNotice()}}</p>}
<div class="table-scroll"><table class="hunt-progress">
<thead><tr><th>House</th><th>Challenge 1</th><th>Challenge 2</th><th>Actions</th></tr></thead>
<tbody>@for(team of huntProgress();track team.house){
<tr><td>{{houseLabel(team.house)}}</td>
@if(editingTeam()===team.house){
<td><select [attr.aria-label]="'Challenge 1 for '+houseLabel(team.house)" [formControl]="challengeEdit">
<option value="in_progress">In progress</option><option value="completed">Completed</option>
</select></td>
<td>{{challengeEdit.value==='completed'?'Unlocked':'Locked'}}</td>
<td><button [disabled]="busy()||saving()" (click)="saveChallenge(team.house,challengeEdit.value)">Save</button>
<button [disabled]="saving()" (click)="editingTeam.set(null)">Cancel</button></td>
} @else {
<td>{{team.challenge_1.status==='locked'?'Not started':statusLabel(team.challenge_1.status)}}</td>
<td>{{statusLabel(team.challenge_2.status)}}</td>
<td><button [disabled]="busy()||saving()||huntLoading()||!!editingTeam()" [attr.aria-label]="'Edit Challenge 1 for '+houseLabel(team.house)" (click)="editChallenge(team)">Edit</button></td>
}
</tr>
} @empty {<tr><td colspan="4">{{huntLoading()?'Loading progress…':'No progress available.'}}</td></tr>}
</tbody></table></div>
</section>
}
@if(mode()==='group_selection'){
<section class="group-table" aria-label="Group assignments">
<h2>Groups</h2>
<p class="muted">One person per group. Matching names have different IDs.</p>
<div class="table-scroll"><table>
<thead><tr><th>Name</th><th>Group</th><th>Person ID</th><th></th></tr></thead>
<tbody>@for(person of people();track person.id){
<tr>
@if(editingId()===person.id){
<td><input aria-label="Person name" [formControl]="editName" maxlength="100"></td>
<td><select aria-label="Person group" [formControl]="editHouse">
@for(house of houses;track house.value){<option [value]="house.value" [disabled]="houseTaken(house.value,person.id)">{{house.label}}</option>}
</select></td>
} @else {<td>{{person.name}}</td><td><span class="house-badge" [class]="'house-badge '+person.house">{{houseLabel(person.house)}}</span></td>}
<td class="person-id">{{person.id}}</td>
<td>@if(editingId()===person.id){
<button [disabled]="saving()||busy()||!editName.value.trim()" (click)="savePerson(person)">Save</button>
<button [disabled]="saving()" (click)="editingId.set(null)">Cancel</button>
} @else {
<button [disabled]="busy()||saving()" [attr.aria-label]="'Edit person '+person.id" (click)="editPerson(person)">Edit</button>
<button [disabled]="busy()||saving()" [attr.aria-label]="'Delete person '+person.id" (click)="deletePerson(person)">Delete</button>
}</td>
</tr>
} @empty {<tr><td colspan="4">{{peopleLoading()?'Loading groups…':'No people assigned yet.'}}</td></tr>}
</tbody></table></div>
</section>
}
</section>
<footer class="school-footer"><span aria-hidden="true">✦</span> A little curiosity. A little courage. A little magic. <span aria-hidden="true">✦</span></footer>
</main>
`,styleUrl:'./chat.scss'})
export class Chat implements OnDestroy {
  store=inject(ChatStore);
  device=inject(DeviceLink);
  private speakingPlayers=new Set<HTMLAudioElement>();
  message=new FormControl('',{nonNullable:true});
  readonly modes=[{value:'group_selection',label:'Group selection'},{value:'free_talk',label:'Free talk'},{value:'treasure_hunt',label:'Treasure hunt'}] as const;
  mode=signal<ChatMode>(this.savedMode());
  audioEnabled=signal(sessionStorage.getItem('chat-audio-enabled')!=='false');
  autoplay=signal(sessionStorage.getItem('chat-autoplay')!=='false');
  musicEnabled=signal(sessionStorage.getItem('chat-music')!=='false');
  musicBlocked=signal(false);
  private music=new BackgroundMusic();
  blockedAudio=signal<string|null>(null);
  private audioPlayers=viewChildren<ElementRef<HTMLAudioElement>>('replyAudio');
  private pendingAutoplay=new Set<string>();
  exchanges=signal<Exchange[]>([]);busy=signal(false);
  visibleExchanges=computed(()=>this.exchanges().filter(entry=>entry.mode===this.mode()));
  readonly houses=[{value:'gryffindor',label:'Gryffindor'},{value:'hufflepuff',label:'Hufflepuff'},{value:'ravenclaw',label:'Ravenclaw'},{value:'slytherin',label:'Slytherin'}];
  people=signal<Person[]>([]);peopleLoading=signal(false);saving=signal(false);editingId=signal<string|null>(null);
  huntProgress=signal<HuntProgress[]>([]);huntLoading=signal(false);
  editingTeam=signal<string|null>(null);huntNotice=signal('');
  challengeEdit=new FormControl<ChallengeEdit>('in_progress',{nonNullable:true});
  private huntSessionId=this.newRequestId();
  editName=new FormControl('',{nonNullable:true});editHouse=new FormControl('',{nonNullable:true});
  private attempt?:{text:string;mode:ChatMode;id:string};
  private destroyed=false;

  constructor(){
    this.music.setEnabled(this.musicEnabled());
    if(this.mode()==='group_selection')void this.loadPeople();
    if(this.mode()==='treasure_hunt')void this.loadHuntProgress();
  }
  @HostListener('pointerdown')
  @HostListener('keydown')
  async startMusic(){
    if(!this.musicEnabled()||this.destroyed)return;
    const started=await this.music.start();
    if(!this.destroyed&&this.musicEnabled())this.musicBlocked.set(!started);
  }
  changeMusic(event:Event){
    const enabled=(event.target as HTMLInputElement).checked;
    this.musicEnabled.set(enabled);sessionStorage.setItem('chat-music',String(enabled));
    this.music.setEnabled(enabled);this.musicBlocked.set(false);
    if(enabled)void this.startMusic();
  }
  updateMusicVolume(){
    this.music.setReplyPlaying(this.audioPlayers().some(({nativeElement:audio})=>!audio.paused&&!audio.ended&&!audio.error));
  }
  private stopPlayback(){
    this.pendingAutoplay.clear();this.blockedAudio.set(null);
    for(const {nativeElement:audio} of this.audioPlayers()){audio.pause();audio.currentTime=0;}
    this.music.setReplyPlaying(false);
    this.speakingPlayers.clear();this.device.setTalking(false);
  }
  onAudioPlaying(event:Event){
    this.speakingPlayers.add(event.target as HTMLAudioElement);
    this.device.setTalking(true);
  }
  onAudioWaiting(event:Event){
    this.speakingPlayers.delete(event.target as HTMLAudioElement);
    this.device.setTalking([...this.speakingPlayers].some(audio=>!audio.paused&&!audio.ended&&!audio.error));
    this.updateMusicVolume();
  }
  houseLabel(value:string){return this.houses.find(house=>house.value===value)?.label||value;}
  statusLabel(value:string){return ({locked:'Locked',in_progress:'In progress',completed:'Completed',unlocked:'Unlocked'} as Record<string,string>)[value]||value;}
  editChallenge(team:HuntProgress){
    this.huntNotice.set('');
    this.challengeEdit.setValue(team.challenge_1.status==='locked'?'in_progress':team.challenge_1.status);
    this.editingTeam.set(team.house);
  }
  async saveChallenge(house:string,status:ChallengeEdit|'restart'){
    if(this.busy()||this.saving()||this.huntLoading())return;
    const label=house==='all'?'all four houses':this.houseLabel(house);
    if(status==='restart'&&!confirm(`Restart Challenge 1 for ${label}? This resets attempts and hints, locks Challenge 2 and starts a fresh chat. Previous chats stay saved.`))return;
    this.saving.set(true);
    try{
      const progress=await this.store.run(()=>this.store.request<HuntProgress[]>('PATCH','/chat/treasure-hunt/progress',{house,status}));
      if(!progress||this.destroyed)return;
      this.huntProgress.set(progress);
      this.editingTeam.set(null);
      this.attempt=undefined;
      if(status==='restart')this.clearTeamChat();
      this.huntNotice.set(status==='restart'?`Challenge 1 restarted for ${label}.`:`Challenge 1 updated for ${label}.`);
    }finally{this.saving.set(false);}
  }
  async loadHuntProgress(){
    if(this.destroyed)return;
    this.huntLoading.set(true);
    try{
      const progress=await this.store.request<HuntProgress[]>('GET','/chat/treasure-hunt/progress');
      if(!this.destroyed)this.huntProgress.set(progress);
    }catch{if(!this.destroyed&&!this.store.error())this.store.error.set('Unable to load challenge progress. Please retry.');}
    finally{this.huntLoading.set(false);}
  }
  houseTaken(house:string,id:string){return this.people().some(person=>person.id!==id&&person.house===house);}
  async loadPeople(){
    if(this.destroyed)return;
    this.peopleLoading.set(true);
    try{const people=await this.store.request<Person[]>('GET','/chat/participants');if(!this.destroyed)this.people.set(people);}
    catch{if(!this.destroyed&&!this.store.error())this.store.error.set('Unable to load groups. Refresh and retry.');}
    finally{this.peopleLoading.set(false);}
  }
  editPerson(person:Person){this.editingId.set(person.id);this.editName.setValue(person.name);this.editHouse.setValue(person.house);}
  async savePerson(person:Person){
    if(this.saving()||this.busy()||!this.editName.value.trim())return;
    this.saving.set(true);
    try{
      const saved=await this.store.run(()=>this.store.request<Person>('PATCH','/chat/participants/'+person.id,{name:this.editName.value.trim(),house:this.editHouse.value}));
      if(saved&&!this.destroyed){this.people.update(people=>people.map(row=>row.id===saved.id?saved:row));this.editingId.set(null);}
    }finally{this.saving.set(false);}
  }
  async deletePerson(person:Person){
    if(this.busy()||this.saving()||!confirm(`Delete ${person.name} (${person.id})? This frees ${this.houseLabel(person.house)}.`))return;
    this.saving.set(true);
    try{
      const result=await this.store.run(()=>this.store.request<{ok:boolean}>('DELETE','/chat/participants/'+person.id));
      if(result?.ok&&!this.destroyed){
        this.people.update(people=>people.filter(row=>row.id!==person.id));
        if(this.editingId()===person.id)this.editingId.set(null);
        this.attempt=undefined;
      }
    }finally{this.saving.set(false);}
  }

  private savedMode():ChatMode{
    const value=sessionStorage.getItem('chat-mode');
    return this.modes.some(option=>option.value===value)?value as ChatMode:'free_talk';
  }
  changeAudioEnabled(event:Event){
    if(this.busy())return;
    const enabled=(event.target as HTMLInputElement).checked;
    this.audioEnabled.set(enabled);sessionStorage.setItem('chat-audio-enabled',String(enabled));
    if(!enabled)this.stopPlayback();
  }
  changeAutoplay(event:Event){
    const enabled=(event.target as HTMLInputElement).checked;
    this.autoplay.set(enabled);sessionStorage.setItem('chat-autoplay',String(enabled));
    if(!enabled){this.pendingAutoplay.clear();this.blockedAudio.set(null);}
  }
  async playReceivedAudio(event:Event){
    const player=event.target as HTMLAudioElement;
    const url=player.src;
    if(!this.pendingAutoplay.delete(url)||!this.autoplay()||this.destroyed)return;
    try{await player.play();}
    catch(error){
      if(error instanceof DOMException&&error.name==='AbortError')return;
      if(!this.destroyed&&player.isConnected&&this.autoplay())this.blockedAudio.set(url);
    }
  }
  onAudioPlay(event:Event){
    const player=event.target as HTMLAudioElement;
    for(const audio of this.audioPlayers())if(audio.nativeElement!==player)audio.nativeElement.pause();
    this.music.setReplyPlaying(true);
    this.blockedAudio.set(null);
  }
  changeMode(event:Event){
    if(this.busy()||this.saving())return;
    const value=(event.target as HTMLSelectElement).value;
    if(!this.modes.some(option=>option.value===value))return;
    this.stopPlayback();
    this.mode.set(value as ChatMode);sessionStorage.setItem('chat-mode',value);this.store.error.set('');
    this.editingId.set(null);
    this.editingTeam.set(null);this.huntNotice.set('');
    if(value==='group_selection')void this.loadPeople();
    if(value==='treasure_hunt')void this.loadHuntProgress();
  }

  async send(){
    const text=this.message.value.trim();
    if(!text||this.busy()||this.saving())return;
    this.stopPlayback();
    const mode=this.mode();
    if(mode==='treasure_hunt'){this.editingTeam.set(null);this.huntNotice.set('');}
    if(this.attempt?.text!==text||this.attempt.mode!==mode)this.attempt={text,mode,id:crypto.randomUUID?.()||this.newRequestId()};
    const request_id=this.attempt.id;
    this.busy.set(true);
    try{
      await this.store.run(async()=>{
        let context=mode==='treasure_hunt'?[]:this.visibleExchanges();
        if(mode==='group_selection'){
          let lastAssigned=-1;context.forEach((entry,index)=>{if(entry.assignedPerson)lastAssigned=index;});
          context=context.slice(lastAssigned+1);
        }
        const history=context.slice(mode==='free_talk'?-2:-10).map(({participant,response})=>({participant,response}));
        const reply=await this.store.request<AudioReply>('POST','/chat/audio',{text,history,mode,request_id,audio_enabled:this.audioEnabled(),...(mode==='treasure_hunt'?{session_id:this.huntSessionId}:{})});
        if(this.destroyed)return;
        this.attempt=undefined;
        const entry:Exchange={...reply,id:request_id,participant:text,assignedPerson:reply.participant,mode};
        this.exchanges.update(entries=>[...entries,entry]);
        if(reply.treasure_hunt)this.huntProgress.update(teams=>teams.map(team=>team.house===reply.treasure_hunt!.house?reply.treasure_hunt!:team));
        // Preserve any new text entered while the reply was being generated.
        if(this.message.value.trim()===text)this.message.reset();
        await this.fetchAudio(entry);
      });
    }finally{this.busy.set(false);if(mode==='group_selection')await this.loadPeople();if(mode==='treasure_hunt')await this.loadHuntProgress();}
  }
  private newRequestId(){
    // randomUUID is unavailable on HTTP LAN origins; getRandomValues still works.
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
    const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }
  private async fetchAudio(entry:Exchange){
    if(!entry.audio_id)return;
    let blob=await this.store.fetchAudio(entry.audio_id);
    let downloadName=entry.audio_id;
    if(entry.mode==='group_selection'&&entry.assignedPerson&&!entry.needs_clarification){
      try{
        blob=await appendCeremony(blob);
        downloadName=entry.audio_id.replace(/\.[^.]+$/,'')+'-ceremony.wav';
      }catch{
        if(!this.destroyed)this.store.error.set('Your announcement is ready, but the ceremony clip could not be added.');
      }
    }
    if(this.destroyed)return;
    const url=URL.createObjectURL(blob);
    if(this.autoplay())this.pendingAutoplay.add(url);
    this.exchanges.update(entries=>entries.map(item=>item.id===entry.id?{...item,url,downloadName}:item));
  }
  async loadAudio(entry:Exchange){
    if(this.busy())return;
    this.busy.set(true);
    try{await this.store.run(()=>this.fetchAudio(entry));}finally{this.busy.set(false);}
  }
  onEnter(event:Event){
    const key=event as KeyboardEvent;
    if(!key.shiftKey&&!key.isComposing){key.preventDefault();void this.send();}
  }
  newVisitor(){
    if(this.busy()||this.saving()||this.mode()!=='free_talk')return;
    this.stopPlayback();
    for(const entry of this.visibleExchanges())if(entry.url){this.pendingAutoplay.delete(entry.url);URL.revokeObjectURL(entry.url);}
    this.blockedAudio.set(null);
    this.exchanges.update(entries=>entries.filter(entry=>entry.mode!=='free_talk'));
    this.message.reset();this.attempt=undefined;this.store.error.set('');
  }
  newTeam(){
    if(this.busy()||this.saving()||this.mode()!=='treasure_hunt')return;
    this.editingTeam.set(null);this.huntNotice.set('');
    this.clearTeamChat();
  }
  private clearTeamChat(){
    this.stopPlayback();
    for(const entry of this.visibleExchanges())if(entry.url){this.pendingAutoplay.delete(entry.url);URL.revokeObjectURL(entry.url);}
    this.exchanges.update(entries=>entries.filter(entry=>entry.mode!=='treasure_hunt'));
    this.huntSessionId=this.newRequestId();
    this.message.reset();this.attempt=undefined;this.store.error.set('');
  }
  ngOnDestroy(){this.destroyed=true;this.stopPlayback();this.music.destroy();for(const entry of this.exchanges())if(entry.url)URL.revokeObjectURL(entry.url);}
}
