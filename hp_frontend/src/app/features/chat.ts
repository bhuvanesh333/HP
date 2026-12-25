import { VoiceLevel } from '../core/voice-level';
import { ThinkingVoice } from '../core/thinking-voice';
import { ReplySpeaker, testTone } from '../core/reply-speaker';
import { Headset } from '../core/headset';
import { Microphone } from '../core/microphone';
import { Component, computed, effect, untracked, inject, signal, viewChildren, ElementRef, HostListener, OnDestroy } from '@angular/core';
import { ReactiveFormsModule, FormControl } from '@angular/forms';
import { ChatStore } from '../core/chat-store';
import { appendCeremony } from '../core/ceremony-audio';
import { DeviceLink, PresenceSettings } from '../core/device-link';

interface Person { id:string; name:string; house:string; }
type ChallengeEdit='in_progress'|'completed';
interface HuntProgress {
  house:string; active_challenge_id:string|null;
  challenge_1:{status:'locked'|'in_progress'|'completed';completed_at:string|null;spell_attempt_count:number};
  challenge_2:{status:string;completed_at:string|null;released?:boolean};
  challenge_3?:{status:string;found:string[]};
  phones?:number;
}
interface AudioReply { response:string; audio_id:string|null; participant?:Person|null; needs_clarification?:boolean; treasure_hunt?:HuntProgress|null; }
type ChatMode='group_selection'|'free_talk'|'treasure_hunt';
interface Exchange extends Omit<AudioReply,'participant'> { id:string; participant:string; assignedPerson?:Person|null; mode:ChatMode; url?:string; downloadName?:string; }

@Component({selector:'app-chat',imports:[ReactiveFormsModule],providers:[DeviceLink],template:`
<main class="chat-page">
<header class="session-actions">
  <div class="school-brand"><span class="school-crest" aria-hidden="true">H</span><div><div class="sensor-line">
  @if(device.status()?.nearby && device.status()?.connected){
    <span class="proximity" title="Ultrasonic sensor detected someone nearby">Nearby</span>
  }@else{<span class="school-motto">Hogwarts</span>}
  </div><h1>The Sorting Hat</h1></div></div>
  <nav><a href="/display" target="_blank" rel="noopener" aria-label="Open projector display"><svg viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M12 17v4m-5 0h10"/></svg>Projector</a>
  <button class="text-link sound-link" (click)="soundPanel.focus();soundPanel.scrollIntoView()">Audio</button>
  <button class="text-link sign-out" (click)="store.logout()">Sign out</button></nav>
</header>
<div class="workspace">
<section class="chat" aria-label="Audio chat">
<div class="chamber-toolbar"><div class="mode-picker"><label for="chat-mode">Chat mode</label><select id="chat-mode" [value]="mode()" [disabled]="busy()||saving()" (change)="changeMode($event)">
@for(option of modes;track option.value){<option [value]="option.value" [selected]="option.value===mode()">{{option.label}}</option>}
</select>
</div>
@if(mode()==='free_talk'){
<button class="visitor-button" [disabled]="busy()||saving()" (click)="newVisitor()"><span aria-hidden="true">↻</span> New visitor</button>
}
@if(mode()==='treasure_hunt'){
<button class="visitor-button" [disabled]="busy()||saving()" (click)="newTeam()"><span aria-hidden="true">↻</span> New team</button>
}
</div>
<div #messages class="messages" tabindex="0" aria-label="Conversation" aria-live="polite" [attr.aria-busy]="busy()">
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
<p class="eyebrow">Hogwarts &nbsp; / &nbsp; {{mode()==='free_talk'?'Free talk':mode()==='treasure_hunt'?'Treasure hunt':'Group selection'}}</p>
<h2>{{mode()==='free_talk'?'Ask the Hat':mode()==='treasure_hunt'?'Need a clue?':'Find your house'}}</h2>
<p>{{mode()==='group_selection'?'Share your name to be sorted into a house.':mode()==='treasure_hunt'?'Tell me your house and where you are stuck. I will give you a small hint.':'Start with a question or a simple hello.'}}</p>
</div>
}
@if(busy()){<p class="muted" role="status">{{audioEnabled()?'The Hat is thinking…':'Creating reply…'}}</p>}
</div>
<div class="input-switch" role="group" aria-label="Input plan">
<button type="button" [attr.aria-pressed]="plan()==='A'" (click)="changePlan('A')"><svg viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-4 0h8"/></svg>Voice <small>Plan A</small></button>
<button type="button" [attr.aria-pressed]="plan()==='B'" (click)="changePlan('B')"><svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8"/></svg>Keyboard <small>Plan B</small></button>
</div>
@if(plan()==='A'){
<div class="composer voice" [class.recording]="micActive()">
  <div class="composer-input">
    <strong role="status"><i aria-hidden="true"></i>{{voiceStatus()}}</strong>
    <button class="primary" type="button" [disabled]="!micActive()&&(busy()||saving())"
      (click)="toggleMic()">{{micActive()?'Stop microphone':'Start microphone'}}</button>
  </div>
  <p class="composer-hint">Pause for one second to send. The mic resumes after each reply.</p>
  @if(lastSpeech()&&busy()){<p>Heard &middot; {{lastSpeech()}}</p>}
</div>
}@else{
<form class="composer" (submit)="$event.preventDefault();send()">

<div class="composer-input"><textarea id="wizard-message" aria-label="Message" [formControl]="message" maxlength="4000" rows="2" placeholder="Type a message..." (keydown.enter)="onEnter($event)"></textarea>
<button class="primary" type="submit" [disabled]="busy()||saving()||!message.value.trim()">Send <span aria-hidden="true">✧</span></button></div>
<p class="composer-hint">Enter to send <span aria-hidden="true">·</span> Shift + Enter for a new line</p>
</form>
}
@if(mode()==='treasure_hunt'){
<section class="group-table" aria-label="Treasure hunt progress">
<div class="hunt-heading">
<h2>Challenge progress</h2>
<a class="qr-link" href="/qr-codes" target="_blank" rel="opener">QR codes: generate &amp; print &#8599;</a>
</div>
<p class="muted">Tell the hat your house once. Then just say the spell to finish Challenge 1. Choose New team when another team visits.</p>
@if(huntNotice()){<p role="status">{{huntNotice()}}</p>}
<div class="table-scroll"><table class="hunt-progress">
<thead><tr><th>House</th><th>Challenge 1</th><th>Challenge 2</th><th>Challenge 3</th><th>Actions</th></tr></thead>
<tbody>@for(team of huntProgress();track team.house){
<tr><td>{{houseLabel(team.house)}}</td>
@if(editingTeam()===team.house){
<td><select [attr.aria-label]="'Challenge 1 for '+houseLabel(team.house)" [formControl]="challengeEdit">
<option value="in_progress">In progress</option><option value="completed">Completed</option>
</select></td>
<td>{{challengeEdit.value==='completed'?'Unlocked':'Locked'}}</td>
<td>&ndash;</td>
<td><button [disabled]="busy()||saving()" (click)="saveChallenge(team.house,challengeEdit.value)">Save</button>
<button [disabled]="saving()" (click)="editingTeam.set(null)">Cancel</button></td>
} @else {
<td>{{team.challenge_1.status==='locked'?'Not started':statusLabel(team.challenge_1.status)}}
@if(team.challenge_1.status!=='locked'){<button class="restart" [disabled]="busy()||saving()||huntLoading()||!!editingTeam()" [attr.aria-label]="'Restart Challenge 1 for '+houseLabel(team.house)" (click)="restartChallenge(team.house,1)">Restart</button>}
</td>
<td>{{statusLabel(team.challenge_2.status)}}
@if(team.challenge_2.status==='unlocked'){
@if(team.challenge_2.released){ &middot; Dobby released }
@else{<button (click)="release(team.house)">Confirm socks</button>}
}
@if(team.phones){<button (click)="resetPhones(team)">{{team.phones}} of 5 phones &middot; Reset</button>}
@if(team.challenge_2.status!=='locked'){<button class="restart" [disabled]="busy()||saving()||huntLoading()||!!editingTeam()" [attr.aria-label]="'Restart Challenge 2 for '+houseLabel(team.house)" (click)="restartChallenge(team.house,2)">Restart</button>}
</td>
<td>{{team.challenge_3?.status==='completed'?'Won':team.challenge_3?.status==='unlocked'?team.challenge_3!.found.length+' of 7 found':'–'}}
@if(team.challenge_3&&team.challenge_3.status!=='locked'){<button class="restart" [disabled]="busy()||saving()||huntLoading()||!!editingTeam()" [attr.aria-label]="'Restart Challenge 3 for '+houseLabel(team.house)" (click)="restartChallenge(team.house,3)">Restart</button>}
</td>
<td><button [disabled]="busy()||saving()||huntLoading()||!!editingTeam()" [attr.aria-label]="'Edit Challenge 1 for '+houseLabel(team.house)" (click)="editChallenge(team)">Edit</button></td>
}
</tr>
} @empty {<tr><td colspan="5">{{huntLoading()?'Loading progress…':'No progress available.'}}</td></tr>}
@if(huntProgress().length){
<tr class="all-houses"><td>All houses</td>
@for(number of [1,2,3];track number){
<td><button class="restart" [disabled]="busy()||saving()||huntLoading()||!!editingTeam()||!started(number)" [attr.aria-label]="'Restart Challenge '+number+' for all'" (click)="restartChallenge('all',number)">Restart for all</button></td>
}
<td></td></tr>
}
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
<aside #soundPanel tabindex="-1" class="sound-panel" aria-label="Audio controls">
<a href="/arduino" target="_blank" rel="opener" class="hardware">Arduino controls <span>Motors &amp; sensor &#8599;</span></a>
<div class="sound-heading"><h2>Audio setup</h2><span [class.on]="micActive()">{{micActive()?'Mic on':'Mic off'}}</span></div>
<button type="button" class="refresh" (click)="findDevices()" [disabled]="micActive()">
<svg viewBox="0 0 24 24"><path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6"/></svg>
{{devices().length?'Refresh devices':'Allow access and list devices'}}</button>
    @if(plan()==='A'){
    <label>Microphone
      <select [disabled]="micActive()" (change)="chooseInput($event)">
        @if(inputId && inputMissing()){
          <option [value]="inputId" selected disabled>Saved microphone unavailable</option>
        }
        <option value="">System default</option>
        @for(d of devices();track d.deviceId+d.kind){
          @if(d.kind==='audioinput'){<option [value]="d.deviceId" [selected]="d.deviceId===inputId">{{d.label}}</option>}
        }
      </select>
    </label>
    @if(micActive()){<small>Stop the microphone to switch inputs.</small>}
    }
    <label>Hat reply speaker
      <select (change)="chooseSpeaker($event)">
        @if(speaker.id && speakerMissing()){
          <option [value]="speaker.id" selected disabled>{{speaker.label||'Saved speaker'}} (unavailable)</option>
        }
        <option value="">System default</option>
        @for(d of devices();track d.deviceId+d.kind){
          @if(d.kind==='audiooutput'&&d.deviceId!=='default'){<option [value]="d.deviceId" [selected]="d.deviceId===speaker.id">{{d.label}}</option>}
        }
      </select>
    </label>
    <button type="button" [disabled]="testing()||busy()" (click)="testSpeaker()"><svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14"/></svg>{{testing()?'Playing tone...':'Test speaker'}}</button>
    <label>Play a recording through the Hat
      <input type="file" accept="audio/*" (change)="selectClip($event)">
    </label>
    <small>Files play locally. Use Save and lock in Arduino controls to enable lip movement.</small>
    @if(clipUrl()){
      <audio #replyAudio style="width:100%" controls preload="auto" [src]="clipUrl()" aria-label="Hat recording" (play)="onAudioPlay($event)" (playing)="onAudioPlaying($event)" (waiting)="onAudioWaiting($event)" (seeking)="onAudioWaiting($event)" (pause)="onAudioWaiting($event)" (ended)="onAudioWaiting($event)" (error)="onAudioWaiting($event)"></audio>
    }
    @if(testStatus()){<p role="status">{{testStatus()}}</p>}

@if(deviceError()){<p role="alert">{{deviceError()}}</p>}
@if(plan()==='A'){
  @if(autoMic() && config().detection){
    <small role="status">{{presence()===null?'Waiting for sensor connection.':manualPause()?'Mic paused. Tap to resume or wait for the next visit.':'Automatic mic enabled. Keep Chat visible.'}}</small>
  }
  <label class="autoplay-option"><input type="checkbox" [checked]="headsetEnabled()" (change)="enableHeadset($event)"> Earphone tap control</label>
  @if(headsetStatus()){<p role="status">{{headsetStatus()}} Play/pause toggles the mic.</p>}

}
<details class="preferences"><summary>Voice settings</summary>
<label class="autoplay-option"><input type="checkbox" [checked]="audioEnabled()" [disabled]="busy()" (change)="changeAudioEnabled($event)"> ElevenLabs voice</label>
<p class="muted">Turn off for text replies with no ElevenLabs API calls.</p>
<label class="autoplay-option"><input type="checkbox" [disabled]="!audioEnabled()" [checked]="autoplay()" (change)="changeAutoplay($event)"> Autoplay audio replies</label>
<label class="autoplay-option"><input type="checkbox" [disabled]="!audioEnabled()||!autoplay()" [checked]="thinkingEnabled()" (change)="changeThinking($event)"> Thinking voice while waiting</label>
</details>
</aside>
</div>
</main>
`,styleUrl:'./chat.scss'})
export class Chat implements OnDestroy {
  plan=signal(sessionStorage.getItem('input-plan')==='A'?'A':'B');
  micActive=signal(false);
  voiceStatus=signal('Microphone off');
  lastSpeech=signal('');
  devices=signal<MediaDeviceInfo[]>([]);
  deviceError=signal('');
  inputId=localStorage.getItem('hat-input')||'';
  speaker=new ReplySpeaker();
  testing=signal(false);
  testStatus=signal('');
  private refreshDevices=()=>void this.listDevices().catch(()=>{});
  inputMissing(){return !this.devices().some(d=>d.kind==='audioinput'&&d.deviceId===this.inputId);}
  speakerMissing(){return !this.devices().some(d=>d.kind==='audiooutput'&&d.deviceId===this.speaker.id);}
  autoMic=signal(localStorage.getItem('hat-auto-mic')!=='false');
  autoVisitor=signal(localStorage.getItem('hat-auto-visitor')!=='false');
  manualPause=signal(false);
  visible=signal(!document.hidden);
  config=computed<PresenceSettings>(()=>this.device.status()?.presence??{detection:true,distance:100,arrival:2,departure:5});
  presence=computed(()=>{
    const status=this.device.status();
    return this.config().detection&&status?.enabled&&status.connected&&status.sensor_live?status.nearby:null;
  });
  private autoStarted=false;
  private presenceTimer?:ReturnType<typeof setTimeout>;
  private resetTimer?:ReturnType<typeof setTimeout>;
  private visiting=false;
  private resetPending=false;

  @HostListener('window:storage',['$event'])
  syncAutomation(event:StorageEvent){
    if(event.key==='hat-auto-mic'){
      this.autoMic.set(event.newValue!=='false');
      this.manualPause.set(false);
      if(!this.autoMic()&&this.autoStarted)this.stopMic();
    }
    if(event.key==='hat-auto-visitor'){
      this.autoVisitor.set(event.newValue!=='false');
      if(!this.autoVisitor())this.resetPending=false;
    }
  }

  private finishVisit(){
    if(!this.resetPending||this.destroyed)return;
    if(this.busy()||this.saving()||this.processing||this.pendingAutoplay.size||
        this.audioPlayers().some(p=>!p.nativeElement.paused&&!p.nativeElement.ended&&!p.nativeElement.error)){
      this.resetTimer=setTimeout(()=>this.finishVisit(),250);
      return;
    }
    this.resetPending=false;
    for(const entry of this.visibleExchanges())if(entry.url)URL.revokeObjectURL(entry.url);
    this.exchanges.update(entries=>entries.filter(entry=>entry.mode!==this.mode()));
    if(this.mode()==='treasure_hunt')this.huntSessionId=this.newRequestId();
    this.attempt=undefined;
    this.lastSpeech.set('');
    this.blockedAudio.set(null);
  }

  toggleMic(){
    if(this.mic){
      this.manualPause.set(this.autoMic()&&this.presence()===true);
      this.stopMic();
    }else{
      this.manualPause.set(false);
      void this.startMic();
    }
  }

  private checkArrival(){
    if(this.destroyed||document.hidden||!this.autoMic()||this.plan()!=='A'||
       this.presence()!==true||this.manualPause()||this.mic)return;
    // Wait for all playback to finish before opening the microphone.
    if(this.resetPending||this.busy()||this.saving()||this.testing()||this.pendingAutoplay.size||
       this.audioPlayers().some(p=>!p.nativeElement.paused&&!p.nativeElement.ended&&!p.nativeElement.error)){
      this.presenceTimer=setTimeout(()=>this.checkArrival(),300);
      return;
    }
    void this.startMic(true);
  }

  headsetEnabled=signal(false);
  headsetStatus=signal('');
  private headset=new Headset(
    ()=>this.toggleMic(),
    message=>this.headsetStatus.set(message)
  );

  enableHeadset(event:Event){
    const enabled=(event.target as HTMLInputElement).checked;
    this.headsetEnabled.set(enabled);
    if(enabled)this.headset.enable(()=>this.store.openHeadset());
    else this.headset.disable();
  }

  @HostListener('document:visibilitychange')
  @HostListener('window:pagehide')
  leaveChat(){
    this.visible.set(!document.hidden);
    if(!document.hidden&&this.plan()==='A'&&!this.headsetEnabled())return;
    clearTimeout(this.presenceTimer);
    this.manualPause.set(false);
    this.headset.disable();
    this.headsetEnabled.set(false);
    if(this.mic)this.stopMic();
  }

  async findDevices(){
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      stream.getTracks().forEach(track=>track.stop());
      await this.listDevices();
      this.deviceError.set('');
    }catch{this.deviceError.set('Allow microphone access on localhost or HTTPS.');}
  }

  private async listDevices(){
    const items=await navigator.mediaDevices.enumerateDevices();
    if(this.destroyed)return;
    this.speaker.reconcile(items);
    this.devices.set(items.filter(d=>d.label&&d.deviceId&&d.kind!=='videoinput'));
  }

  chooseInput(event:Event){
    this.inputId=(event.target as HTMLSelectElement).value;
    localStorage.setItem('hat-input',this.inputId);
  }

  chooseSpeaker(event:Event){
    const select=event.target as HTMLSelectElement;
    this.speaker.select(select.value,select.selectedOptions[0].text);
    this.deviceError.set('');
    this.testStatus.set('');
    for(const {nativeElement} of this.audioPlayers()){
      if(!nativeElement.paused)void this.setSpeaker(nativeElement);
    }
  }

  async setSpeaker(player:HTMLAudioElement){
    try{
      await this.speaker.route(player);
      this.deviceError.set('');
      return true;
    }catch(error:any){
      if(!this.destroyed)this.deviceError.set(error.message);
      return false;
    }
  }

  clipUrl=signal('');
  selectClip(event:Event){
    const file=(event.target as HTMLInputElement).files?.[0];
    if(!file)return;
    this.stopPlayback();
    if(this.clipUrl())URL.revokeObjectURL(this.clipUrl());
    this.clipUrl.set(URL.createObjectURL(file));
    this.levels.prepare(this.clipUrl(),file);
  }

  private tone?:HTMLAudioElement;
  async testSpeaker(){
    if(this.testing())return;
    this.testing.set(true);
    this.testStatus.set('');
    this.mic?.listen(false);
    clearTimeout(this.resumeTimer);
    const tone=testTone();
    const url=URL.createObjectURL(tone);
    this.levels.prepare(url,tone);
    const audio=this.tone=new Audio(url);
    audio.onplaying=e=>this.onAudioPlaying(e);
    audio.onwaiting=e=>this.onAudioWaiting(e);
    audio.onpause=e=>this.onAudioWaiting(e);
    try{
      if(!await this.setSpeaker(audio)||this.tone!==audio)return;
      const ended=new Promise<void>(resolve=>{audio.onended=()=>resolve();audio.onabort=()=>resolve();audio.onerror=()=>resolve();});
      await audio.play();
      await ended;
      if(audio.error)throw Error();
      this.testStatus.set('Test tone sent to '+(this.speaker.label||'System default')+'.');
    }catch{this.deviceError.set('Test tone could not play. Check browser sound permissions.');}
    finally{
      this.tone=undefined;
      this.speakingPlayers.delete(audio);
      this.updateTalking();
      URL.revokeObjectURL(url);
      this.testing.set(false);
      this.resumeMic();
    }
  }

  private mic?:Microphone;
  private resumeTimer?:ReturnType<typeof setTimeout>;
  private processing=false;

  changePlan(plan:'A'|'B'){
    if(plan===this.plan())return;
    this.headset.disable();
    this.headsetEnabled.set(false);
    this.manualPause.set(false);
    this.stopMic();
    this.plan.set(plan);
    sessionStorage.setItem('input-plan',plan);
  }

  async startMic(automatic=false){
    if(this.mic||this.busy()||this.saving())return;
    this.autoStarted=automatic;
    this.stopPlayback();
    this.store.error.set('');
    const mic=this.mic=new Microphone();
    this.micActive.set(true);
    this.voiceStatus.set('Opening microphone...');
    try{
      await mic.start(({data})=>{
        if(this.mic!==mic||this.processing)return;
        if(typeof data==='string')this.voiceStatus.set(data==='speech'?'Hearing speech...':'Listening...');
        else void this.transcribe(mic,data);
      },()=>{if(this.mic===mic)this.stopMic('Microphone disconnected. Try again.');},this.inputId);
      if(this.mic===mic){this.resumeMic();void this.listDevices().catch(()=>{});}
    }catch{
      if(this.mic===mic)this.stopMic('Check microphone selection and permission on localhost or HTTPS.');
    }
  }

  stopMic(status='Microphone off'){
    this.autoStarted=false;
    clearTimeout(this.resumeTimer);
    this.mic?.close();
    this.mic=undefined;
    this.processing=false;
    this.micActive.set(false);
    this.voiceStatus.set(status);
    this.lastSpeech.set('');
  }

  private resumeMic(){
    clearTimeout(this.resumeTimer);
    if(!this.mic||this.processing)return;
    this.voiceStatus.set('Waiting for reply audio...');
    this.resumeTimer=setTimeout(()=>{
      if(!this.mic||this.processing||this.pendingAutoplay.size||
        this.audioPlayers().some(p=>!p.nativeElement.paused&&!p.nativeElement.ended&&!p.nativeElement.error))return;
      this.mic.listen(true);
      this.voiceStatus.set('Listening...');
    },450);
  }

  private async transcribe(mic:Microphone,pcm:ArrayBuffer){
    this.processing=true;
    this.voiceStatus.set('Transcribing with WhisperX...');
    try{
      const audio=new Blob([pcm],{type:'application/octet-stream'});
      const result=await this.store.request<{text:string}>('POST','/chat/transcribe',audio,180000);
      if(this.mic!==mic||!result.text.trim())return;
      this.lastSpeech.set(result.text);
      this.voiceStatus.set('Waiting for the Hat...');
      if(this.saving()||this.busy())throw Error();
      await this.send(result.text);
      if(this.mic===mic&&this.store.error())this.stopMic('Reply failed. Check the error and restart the microphone.');
    }catch(error:any){
      if(this.mic===mic)this.stopMic(error.error?.error?.message||'Voice input failed. Try again or switch to Plan B.');
    }finally{
      if(this.mic===mic){this.processing=false;this.resumeMic();}
    }
  }

  store=inject(ChatStore);
  device=inject(DeviceLink);
  private speakingPlayers=new Set<HTMLAudioElement>();
  message=new FormControl('',{nonNullable:true});
  readonly modes=[{value:'group_selection',label:'Group selection'},{value:'free_talk',label:'Free talk'},{value:'treasure_hunt',label:'Treasure hunt'}] as const;
  mode=signal<ChatMode>(this.savedMode());
  audioEnabled=signal(sessionStorage.getItem('chat-audio-enabled')!=='false');
  autoplay=signal(sessionStorage.getItem('chat-autoplay')!=='false');
  thinkingEnabled=signal(localStorage.getItem('hat-thinking')!=='false');
  private thinkingPlaying=false;
  private thinking=new ThinkingVoice(this.speaker,playing=>{
    if(this.thinkingPlaying===playing)return;
    this.thinkingPlaying=playing;
    this.updateTalking();
  });

  changeThinking(event:Event){
    const enabled=(event.target as HTMLInputElement).checked;
    this.thinkingEnabled.set(enabled);
    localStorage.setItem('hat-thinking',String(enabled));
    if(!enabled)this.thinking.stop();
  }

  private levels=new VoiceLevel(()=>this.store.openLevels(),()=>this.deviceError.set('Cannot analyse this clip. Try fixed swing.'));
  private updateTalking(){
    const active=[...this.speakingPlayers].find(a=>!a.paused&&!a.ended&&!a.error);
    this.levels.follow(active??(this.thinkingPlaying?this.thinking.player:undefined));
    this.device.setTalking(this.thinkingPlaying||!!active);
  }
  blockedAudio=signal<string|null>(null);
  private messages=viewChildren<ElementRef<HTMLElement>>('messages');
  private showLatest(){
    requestAnimationFrame(()=>{
      const box=this.messages()[0]?.nativeElement;
      if(box)box.scrollTop=box.scrollHeight;
    });
  }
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
  private progressTimer=setInterval(()=>{
    if(this.mode()==='treasure_hunt'&&!this.busy()&&!this.saving()&&!this.huntLoading()
      &&!this.editingTeam()&&this.huntProgress().some(t=>t.challenge_2.status==='unlocked')){
      void this.loadHuntProgress();
    }
  },5000);

  constructor(){
    effect(()=>{
      const nearby=this.presence();
      untracked(()=>{
        if(nearby===true)this.visiting=true;
        else if(nearby===false&&this.visiting){
          this.visiting=false;
          this.manualPause.set(false);
          if(this.autoMic()&&this.mic)this.stopMic();
          if(this.autoVisitor()){
            this.resetPending=true;
            this.finishVisit();
          }
        }else if(nearby===null){
          this.visiting=false;
          if(this.autoStarted)this.stopMic();
        }
      });
    });
    effect(cleanup=>{
      const mode=this.mode();
      if(this.visible()&&this.autoMic()&&this.plan()==='A'&&this.presence()===true){
        this.presenceTimer=setTimeout(()=>{if(mode===this.mode())this.checkArrival();},0);
        cleanup(()=>clearTimeout(this.presenceTimer));
      }
    });
    navigator.mediaDevices?.addEventListener?.('devicechange',this.refreshDevices);
    this.refreshDevices();
    if(this.mode()==='group_selection')void this.loadPeople();
    if(this.mode()==='treasure_hunt')void this.loadHuntProgress();
  }
  private stopPlayback(){
    if(this.tone){
      this.tone.pause();
      this.tone.removeAttribute('src');
      this.tone.load();
      this.tone=undefined;
    }
    this.thinking.stop();
    this.pendingAutoplay.clear();this.blockedAudio.set(null);
    for(const {nativeElement:audio} of this.audioPlayers()){audio.pause();audio.currentTime=0;}
    this.speakingPlayers.clear();this.levels.stop();this.device.setTalking(false);
  }
  onAudioPlaying(event:Event){
    this.speakingPlayers.add(event.target as HTMLAudioElement);
    this.updateTalking();
  }
  onAudioWaiting(event:Event){
    const player=event.target as HTMLAudioElement;
    if(player.error)this.pendingAutoplay.delete(player.src);
    this.speakingPlayers.delete(player);
    this.updateTalking();
    this.resumeMic();
  }
  houseLabel(value:string){return this.houses.find(house=>house.value===value)?.label||value;}
  statusLabel(value:string){return ({locked:'Locked',in_progress:'In progress',completed:'Completed',unlocked:'Unlocked'} as Record<string,string>)[value]||value;}
  editChallenge(team:HuntProgress){
    this.huntNotice.set('');
    this.challengeEdit.setValue(team.challenge_1.status==='locked'?'in_progress':team.challenge_1.status);
    this.editingTeam.set(team.house);
  }
  /** Whether any house has reached this challenge. */
  started(number:number){
    return this.huntProgress().some(team=>(number===1?team.challenge_1:number===2?team.challenge_2:team.challenge_3)?.status!=='locked');
  }
  async restartChallenge(house:string,challenge:number){
    if(this.busy()||this.saving()||this.huntLoading())return;
    const label=house==='all'?'all houses':this.houseLabel(house);
    const effect=challenge===1?'Everything for this round is cleared: attempts, hints, Dobby, phones and Horcruxes. The team starts by telling the Hat its house.'
      :challenge===2?'Challenge 1 stays complete. Dobby, joined phones and Horcruxes are cleared. The team starts by finding the socks.'
      :'Challenges 1 and 2 stay complete, and phones stay joined. All found and destroyed Horcruxes are cleared.';
    if(!confirm(`Restart Challenge ${challenge} for ${label}?\n\n${effect}`))return;
    this.saving.set(true);
    try{
      const progress=await this.store.run(()=>this.store.request<HuntProgress[]>('POST','/chat/treasure-hunt/restart',{house,challenge}));
      if(!progress||this.destroyed)return;
      this.huntProgress.set(progress);
      this.attempt=undefined;
      if(challenge===1)this.clearTeamChat();
      this.huntNotice.set(`Challenge ${challenge} restarted for ${label}.`);
    }finally{this.saving.set(false);}
  }
  async saveChallenge(house:string,status:ChallengeEdit){
    if(this.busy()||this.saving()||this.huntLoading())return;
    this.saving.set(true);
    try{
      const progress=await this.store.run(()=>this.store.request<HuntProgress[]>('PATCH','/chat/treasure-hunt/progress',{house,status}));
      if(!progress||this.destroyed)return;
      this.huntProgress.set(progress);
      this.editingTeam.set(null);
      this.attempt=undefined;
      this.huntNotice.set(`Challenge 1 updated for ${this.houseLabel(house)}.`);
    }finally{this.saving.set(false);}
  }
  async release(house:HuntProgress['house']){
    if(!confirm('Has '+this.houseLabel(house)+' returned the socks to Dobby?'))return;
    const result=await this.store.run(()=>this.store.request<HuntProgress>('POST','/chat/treasure-hunt/release/'+house));
    if(result)this.huntNotice.set(`Dobby of ${this.houseLabel(house)} is released and can now find and scan the QR code.`);
    await this.loadHuntProgress();
  }
  async resetPhones(team:HuntProgress){
    const house=this.houseLabel(team.house);
    if(!confirm('Remove all '+house+' phones? Found items stay. The team must scan a new Join QR.'))return;
    await this.store.run(()=>this.store.request('POST','/chat/treasure-hunt/phones/'+team.house+'/reset'));
    this.huntNotice.set(`${house} phones are removed. On the display open House progress, Join phones, and enter the socks PIN.`);
    await this.loadHuntProgress();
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
    if(!enabled){this.thinking.stop();this.pendingAutoplay.clear();this.blockedAudio.set(null);this.resumeMic();}
  }
  async playReceivedAudio(event:Event){
    const player=event.target as HTMLAudioElement;
    const url=player.src;
    if(!this.pendingAutoplay.delete(url)||!this.autoplay()||this.destroyed)return;
    if(!await this.setSpeaker(player)){this.resumeMic();return;}
    if(this.destroyed||!player.isConnected||!this.autoplay())return;
    try{await player.play();}
    catch(error){
      this.resumeMic();
      if(error instanceof DOMException&&error.name==='AbortError')return;
      if(!this.destroyed&&player.isConnected&&this.autoplay())this.blockedAudio.set(url);
    }
  }
  onAudioPlay(event:Event){
    this.thinking.stop();
    if(this.mic){
      clearTimeout(this.resumeTimer);
      this.mic.listen(false);
      this.voiceStatus.set('Microphone paused during playback');
    }
    const player=event.target as HTMLAudioElement;
    if((player.sinkId||'')!==this.speaker.id){
      player.pause();
      void this.setSpeaker(player).then(ok=>{
        if(ok&&!this.destroyed&&player.isConnected)void player.play().catch(()=>this.blockedAudio.set(player.src));
      });
      return;
    }
    for(const audio of this.audioPlayers())if(audio.nativeElement!==player)audio.nativeElement.pause();
    this.blockedAudio.set(null);
  }
  changeMode(event:Event){
    if(this.busy()||this.saving())return;
    const value=(event.target as HTMLSelectElement).value;
    if(!this.modes.some(option=>option.value===value))return;
    if(this.mic)this.stopMic();
    this.stopPlayback();
    this.resetPending=false;
    this.showLatest();
    this.mode.set(value as ChatMode);sessionStorage.setItem('chat-mode',value);this.store.error.set('');
    this.editingId.set(null);
    this.editingTeam.set(null);this.huntNotice.set('');
    if(value==='group_selection')void this.loadPeople();
    if(value==='treasure_hunt')void this.loadHuntProgress();
  }

  async send(spoken?:string){
    const text=(spoken??this.message.value).trim();
    if(!text||this.busy()||this.saving())return;
    this.stopPlayback();
    const mode=this.mode();
    if(mode==='treasure_hunt'){this.editingTeam.set(null);this.huntNotice.set('');}
    if(this.attempt?.text!==text||this.attempt.mode!==mode)this.attempt={text,mode,id:crypto.randomUUID?.()||this.newRequestId()};
    const request_id=this.attempt.id;
    this.busy.set(true);
    this.showLatest();
    if(this.audioEnabled()&&this.autoplay()&&this.thinkingEnabled()){
      this.levels.prepare(this.thinking.player.src);
      this.thinking.start();
    }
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
        this.showLatest();
        if(reply.treasure_hunt)this.huntProgress.update(teams=>teams.map(team=>team.house===reply.treasure_hunt!.house?reply.treasure_hunt!:team));
        // Preserve any new text entered while the reply was being generated.
        if(!spoken&&this.message.value.trim()===text)this.message.reset();
        await this.fetchAudio(entry);
      });
    }finally{this.thinking.stop();this.busy.set(false);if(mode==='group_selection')await this.loadPeople();if(mode==='treasure_hunt')await this.loadHuntProgress();}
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
    this.levels.prepare(url,blob);
    this.showLatest();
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
    if(this.mic)this.stopMic();
    if(this.busy()||this.saving()||this.mode()!=='free_talk')return;
    this.stopPlayback();
    for(const entry of this.visibleExchanges())if(entry.url){this.pendingAutoplay.delete(entry.url);URL.revokeObjectURL(entry.url);}
    this.blockedAudio.set(null);
    this.exchanges.update(entries=>entries.filter(entry=>entry.mode!=='free_talk'));
    this.message.reset();this.attempt=undefined;this.store.error.set('');
  }
  newTeam(){
    if(this.mic)this.stopMic();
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
  ngOnDestroy(){if(this.clipUrl())URL.revokeObjectURL(this.clipUrl());clearTimeout(this.resetTimer);navigator.mediaDevices?.removeEventListener?.('devicechange',this.refreshDevices);clearInterval(this.progressTimer);this.destroyed=true;this.headset.disable();this.stopMic();this.stopPlayback();this.thinking.destroy();for(const entry of this.exchanges())if(entry.url)URL.revokeObjectURL(entry.url);}
}
