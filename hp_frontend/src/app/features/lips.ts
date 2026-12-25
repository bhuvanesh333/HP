import {lipLead} from '../core/voice-level';
import {Component, OnDestroy, inject, signal} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {ChatStore} from '../core/chat-store';

interface Swing {closed:number;opened:number;mirror:boolean;offset:number}
const defaults={reactive:true,sensitivity:60,smoothing:70,threshold:20,maximum:80};
interface Calibration {
  response:typeof defaults; capable:boolean;
  locked:boolean; zeroed:boolean; centered:boolean; cycle_ms:number; motors:Swing[]; revision:number;
  online:boolean; applied:boolean;
}

@Component({
  selector:'app-lips',
  imports:[FormsModule],
  template:`
<div class="bar"><h2>Lip motors</h2>
    <button class="stop" type="button" (click)="command(-2)">Emergency stop</button>
</div>
@if(error()){<p role="alert">{{error()}} <button (click)="load(true)">Reload settings</button></p>}
@if(saved();as state){
    <p role="status">{{!state.online?'ESP32 offline':!state.applied?'Waiting for ESP32 confirmation':state.zeroed?'Holding 0 degrees':state.centered?'Holding 90 degrees':state.locked?'Locked - follows speech':'Unlocked - tests run once'}}</p>
    <div class="holds"><small>Move the upper-right signal from D27 to D25 before testing. D27 controls only the lower right.</small>
    <button type="button" [disabled]="saving()||!state.online" (click)="save(true,true)">Reset to 0&deg;</button>
    <button type="button" [disabled]="saving()||!state.online" (click)="save(true,false,true)">Center 90&deg;</button>
    </div><p>Mirror reverses the left motor around 90&deg;. Trim adjusts the result by up to 30&deg;. Opening direction uses increasing angles for clockwise and decreasing angles for anticlockwise. Check each motor with a small test swing, as mounting can reverse the visible motion.</p>
    @if(response.reactive){
      <section style="margin-bottom:12px">
        <label class="speed">Lip timing &middot; {{lead>0?'+':''}}{{lead}} ms
          <input type="range" min="-250" max="250" step="10" style="width:50%;padding:0;accent-color:var(--gold)"
            [value]="lead" (input)="setLead($event)">
        </label>
        <small>Move left if lips start early, right if they lag. Applies immediately in this browser, even when locked.</small>
      </section>
    }
    <form #form="ngForm" (ngSubmit)="save(true)">
      <fieldset [disabled]="state.locked||saving()">
        <section style="margin-bottom:16px">
          <h3>Movement during speech</h3>
          <label class="speed">Mode
            <select name="reactive" [(ngModel)]="response.reactive">
              <option [ngValue]="true">Audio reactive</option>
              <option [ngValue]="false">Fixed swing</option>
            </select>
          </label>
          @if(response.reactive){
            <small>Volume drives the opening. Pitch adds emphasis. Quiet gaps close the lips.</small>
            @if(state.online&&!state.capable){<p>Update the ESP32 firmware to enable reactive movement.</p>}
            @for(field of tuning;track field.key){
              <label class="speed">{{field.label}} {{response[field.key]}}%
                <input type="range" style="width:48%;padding:0;accent-color:var(--gold)" min="0" max="100" [name]="field.key" [(ngModel)]="response[field.key]">
              </label>
            }
            <div class="grid">
              <label>Audio level {{meter()[0]}}% <progress max="100" [value]="meter()[0]" style="width:100%"></progress></label>
              <label>Mouth target {{meter()[1]}}% <progress max="100" [value]="meter()[1]" style="width:100%"></progress></label>
            </div>
          }@else{<small>With the updated ESP32 firmware, opening and timing vary during speech. Each motor stays within its saved angles.</small>}
        </section>
        <div class="grid">
        @for(m of motors;track $index;let i=$index){
          <section>
            <h3>{{locations[i]}} <b>{{names[i]}}</b></h3>
            @if(i%2){
              <label class="mirror"><input type="checkbox" [name]="'mirror'+i" [(ngModel)]="m.mirror"> Mirror {{names[i-1]}}</label>
            }@else{<small class="mirror">Left motor &middot; manual angles</small>}
            <div class="angles">
              @if(m.mirror){
                <label>Closed<output>{{angle(i,'closed')}}&deg;</output></label>
                <label>Open<output>{{angle(i,'opened')}}&deg;</output></label>
              }@else{
                <label>Closed &deg;<input type="number" min="0" max="180" required [attr.aria-label]="names[i]+' closed angle'" [name]="'closed'+i" [(ngModel)]="m.closed"></label>
                <label>Open &deg;<input type="number" min="0" max="180" required [attr.aria-label]="names[i]+' open angle'" [name]="'open'+i" [(ngModel)]="m.opened"></label>
              }
              <label>Trim &deg;<input type="number" required min="-30" max="30" [name]="'trim'+i" [(ngModel)]="m.offset"></label>
            </div>
            <div class="direction" role="group" [attr.aria-label]="names[i]+' opening direction'">
              <small>Opening direction</small>
              @for(sign of [1,-1];track sign){
                <button type="button" [disabled]="!canTurn(i,sign)"
                  [attr.aria-pressed]="direction(i)===sign"
                  [attr.aria-label]="names[i]+(sign===1?' clockwise':' anticlockwise')"
                  (click)="turn(i,sign)">{{sign===1?'\u21bb Clockwise':'\u21ba Anticlockwise'}}</button>
              }
            </div>
            @if(!direction(i)){
              <small>Holding still. Set different closed and open angles to enable movement.</small>
            }@else if(!canTurn(i,-direction(i))){
              <small>Reversing here would exceed the angle limit. Change the closed angle or swap positions.</small>
              <button type="button" (click)="swap(i)">Swap closed and open</button>
            }@else if(m.mirror){
              <small>Changing direction here turns off mirroring for {{names[i]}}.</small>
            }@else if(i%2===0 && motors[i+1].mirror){
              <small>{{names[i+1]}} follows in the opposite direction.</small>
            }
            <footer><small>Output {{angle(i,'closed')}}&deg; to {{angle(i,'opened')}}&deg;</small>
            <button type="button" [disabled]="!state.online||!valid()" (click)="command(i)">Test {{names[i]}}</button></footer>
            @if(i===3){
              <button type="button" [disabled]="!state.online||saving()" (click)="command(3,true)">Check D27 at 0&deg;</button>
              <small class="guide">Lower right only. Holds 0&deg; briefly, then releases without saving.</small>
            }
          </section>
        }
        </div>
        <label class="speed">{{response.reactive?'Test swing':'Base swing'}} time (ms)
          <input name="cycle" type="number" required min="300" max="3000" step="1" [(ngModel)]="cycle">
        </label>
      </fieldset>
      @if(state.locked){
        <button type="button" [disabled]="saving()" (click)="save(false)">Unlock and stop</button>
      }@else{
        <small class="guide">Use 0&ndash;180&deg; and 300&ndash;3000 ms. Start with small movements. Equal angles hold a channel still.</small>
        @if(!valid()){<small role="alert">Check trim, angles and swing time. Outputs must stay within 0 to 180 degrees.</small>}
        <button type="button" [disabled]="saving()||!state.online||!valid()" (click)="command(-1)">Test all once</button>
        <button class="primary" type="submit" [disabled]="saving()||form.invalid||!valid()">Save and lock</button>
      }
    </form>
  }@else if(!error()){<p>Loading motor settings...</p>}
`,
  styles:[`
    :host{display:block;min-width:0}
    .bar,footer,h3,.speed,.holds{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
    .bar{position:sticky;top:0;z-index:2;background:var(--bg);padding:8px 0;border-bottom:1px solid var(--line)}
    h2,h3{margin:0;font-size:26px}h3{font-size:21px}b{font:600 13px monospace;color:var(--gold)}
    button.stop{background:#852c26;border-color:#ca7364;color:white}
    .holds,section{background:var(--panel);border:1px solid var(--line);padding:16px;border-radius:14px}
    .holds small{flex:1 1 180px}
    small,p{line-height:1.5;color:var(--muted)}p[role=status]{color:var(--gold)}
    fieldset{border:0;min-width:0;margin:0;padding:0}
    .grid,.angles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
    .direction{display:flex;gap:4px;flex-wrap:wrap;margin:14px 0 6px}
    .direction small{width:100%}
    .direction button{padding:6px;flex:auto;font-size:12px}
    .direction button[aria-pressed=true]{background:var(--gold);color:var(--bg)}
    .angles{grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
    label{margin:0;font-size:13px}
    .mirror{display:flex;flex-direction:row;align-items:center;height:24px;margin:10px 0 14px}
    input,output{padding:8px;min-width:0;height:40px;font-size:15px}output{color:var(--gold)}
    input:disabled{color:var(--muted)}input.ng-invalid,p[role=alert]{border-color:salmon;color:salmon}
    footer{margin-top:14px}footer button{padding:6px 10px;min-height:36px}
    .speed{flex-direction:row;margin:16px 0}.speed input{width:100px}
    .guide{display:block;margin-bottom:14px}button.primary{margin-left:8px}
    @media(max-width:620px),(min-width:851px) and (max-width:960px){.grid{grid-template-columns:100%}}
  `]
})
export class Lips implements OnDestroy {
  private store=inject(ChatStore);
  private timer?:ReturnType<typeof setInterval>;
  private loading=false;
  readonly names=['D14','D25','D26','D27'];
  readonly locations=['Upper left','Upper right','Lower left','Lower right'];
  saved=signal<Calibration|null>(null);
  saving=signal(false);
  error=signal('');
  motors:Swing[]=[];
  lead=lipLead();
  setLead(event:Event){
    this.lead=(event.target as HTMLInputElement).valueAsNumber;
    localStorage.setItem('hat-lip-lead',String(this.lead));
  }
  cycle=700;
  response={...defaults};
  tuning=[
    {key:'sensitivity',label:'Sensitivity'},{key:'smoothing',label:'Smoothness'},
    {key:'threshold',label:'Silence threshold'},{key:'maximum',label:'Maximum opening'}
  ] as const;
  meter=signal([0,0]);
  private monitor?:WebSocket;
  private watch(){
    if(this.monitor&&this.monitor.readyState!==WebSocket.CLOSED)return;
    const socket=this.monitor=this.store.openLevels(true);
    socket.onmessage=e=>this.meter.set(JSON.parse(e.data));
    socket.onclose=()=>this.meter.set([0,0]);
  }
  angle(i:number,key:'closed'|'opened'):number{
    const m=this.motors[i];
    return (m.mirror?180-this.angle(i-1,key):m[key])+m.offset;
  }
  direction(i:number){
    return Math.sign(this.angle(i,'opened')-this.angle(i,'closed'));
  }
  private directed(i:number,sign:number){
    const m=this.motors[i];
    const closed=this.angle(i,'closed')-m.offset;
    const span=Math.abs(this.angle(i,'opened')-this.angle(i,'closed'));
    return {...m,mirror:false,closed,opened:closed+sign*span};
  }
  canTurn(i:number,sign:number){
    const m=this.directed(i,sign);
    const output=m.opened+m.offset;
    const angles=[m.closed,m.opened,output,this.angle(i,'closed')];
    if(i%2===0&&this.motors[i+1].mirror)angles.push(180-output+this.motors[i+1].offset);
    return this.direction(i)!==0&&angles.every(a=>Number.isInteger(a)&&a>=0&&a<=180);
  }
  swap(i:number){
    const motor=this.motors[i];
    const next=this.angle(i,'opened');
    const note=motor.mirror?' This also turns off mirroring for this motor.':
      (i%2===0&&this.motors[i+1].mirror?' The mirrored motor will also swap positions.':'');
    if(!confirm('Change '+this.names[i]+' resting position to '+next+' degrees?'+note))return;
    this.motors[i]={...motor,mirror:false,closed:next-motor.offset,opened:this.angle(i,'closed')-motor.offset};
  }
  turn(i:number,sign:number){
    if(this.direction(i)!==sign&&this.canTurn(i,sign)){
      this.motors[i]=this.directed(i,sign);
    }
  }
  valid(){
    return Number.isInteger(this.cycle)&&this.cycle>=300&&this.cycle<=3000&&this.motors.every((m,i)=>
      Number.isInteger(m.offset)&&Math.abs(m.offset)<=30&&
      [m.closed,m.opened,this.angle(i,'closed'),this.angle(i,'opened')].every(x=>Number.isInteger(x)&&x>=0&&x<=180));
  }
  async command(channel:number,zeroCheck=false){
    const old=this.saved();
    const stop=channel===-2;
    const prompt=zeroCheck?'Move only D27 to 0 degrees, bypassing trim and mirror, then release? Check that the linkage is free.':'Test one swing with a pause at the open angle? Check linkage clearance first.';
    if(!stop&&(!old||this.saving()||(!zeroCheck&&!this.valid())||!confirm(prompt)))return;
    const motors=zeroCheck?old!.motors.map((m,i)=>i===channel?{closed:0,opened:0,offset:0,mirror:false}:m):this.motors;
    this.saving.set(true);
    this.error.set('');
    try{
      const data=await this.store.request<Calibration>('POST','/device/lips?action='+(stop?'stop':'test&channel='+channel),
        stop?undefined:{...old,motors,cycle_ms:zeroCheck?600:this.cycle},5000);
      if(data.revision>=(this.saved()?.revision??0))this.saved.set(data);
    }catch{this.error.set(stop?'Stop unconfirmed. Disconnect servo power if needed.':'Test failed. Check connection and settings.');}
    finally{this.saving.set(false);}
  }

  constructor(){
    void this.load();
    this.timer=setInterval(()=>void this.load(),2000);
  }
  private display(data:Calibration){
    if(data.revision<(this.saved()?.revision??0))return;
    this.saved.set(data);
    this.motors=data.motors.map(m=>({...m}));
    this.response={...defaults,...data.response};
    this.cycle=data.cycle_ms;
  }
  async load(force=false){
    if(this.loading||this.saving())return;
    this.watch();
    this.loading=true;
    try{
      const data=await this.store.request<Calibration>('GET','/device/lips',undefined,4000);
      if(this.saving()||data.revision<(this.saved()?.revision??0))return;
      if(force||data.revision!==this.saved()?.revision)this.display(data);
      else this.saved.set(data);
      if(force||this.error().startsWith('Cannot read'))this.error.set('');
    }catch{this.error.set('Cannot read motor settings. Check the server.');}
    finally{this.loading=false;}
  }
  async save(lock:boolean,zeroed=false,centered=false){
    const hold=zeroed||centered;
    const old=this.saved();
    if(!old||this.saving()||(!hold&&old.locked===lock))return;
    if(hold&&!confirm('Move all lip servos immediately to '+(zeroed?0:90)+' degrees and hold there, including after reconnecting? Check that the linkage can move freely. Unsaved edits will be discarded.'))return;
    if(lock&&!hold&&!confirm('Lock these angles? The servos will move to their closed positions and swing during speech, including after reconnecting.'))return;
    this.saving.set(true);
    this.error.set('');
    try{
      this.display(await this.store.request<Calibration>('PATCH','/device/lips',
        {revision:old.revision,response:hold?old.response:this.response,locked:lock,zeroed,centered,motors:hold?old.motors:this.motors,cycle_ms:hold?old.cycle_ms:this.cycle},5000));
    }catch(e:any){this.error.set(e.error?.error?.message||'Could not confirm the change. Reload settings.');}
    finally{this.saving.set(false);}
  }
  ngOnDestroy(){this.monitor?.close();clearInterval(this.timer);}
}
