import {Component,computed,inject,signal} from '@angular/core';
import {DeviceLink,PresenceSettings} from '../core/device-link';
import {Lips} from './lips';

@Component({
  selector:'app-arduino', imports:[Lips], providers:[DeviceLink],
  template:`
<main>
  <header><div><span class="eyebrow">Sorting Hat / ESP32</span><h1>Arduino controls</h1></div>
    <a href="/chat" (click)="back($event)">&larr; Back to Chat</a>
  </header>
  <div class="layout">
    <app-lips/>
    <aside>
      <section>
        <h2>Device status</h2>
        @if(device.status();as d){
          <p>ESP32 <strong [class.live]="d.connected">{{d.connected?'Connected':'Offline'}}</strong></p>
          <p>Ultrasonic sensor <strong [class.live]="d.sensor_live">{{!config().detection?'Disabled':!d.sensor_live?'No signal':d.nearby?'Nearby':'Clear'}}</strong></p>
          <p>Hat voice <strong>{{d.talking?'Speaking':'Silent'}}</strong></p>
          @if(d.last_message){<small>{{d.last_message}}</small>}
        }@else{Waiting for device status...}
      </section>
      <section>
        <h2>Visitor detection</h2>
        <small>Changes save automatically. Distance and delays apply to all connected screens.</small>
        <fieldset [disabled]="device.updating()||!device.status()?.presence">
          <label>Detect visitors<input type="checkbox" [checked]="config().detection" (change)="savePresence('detection',$event)"></label>
          @for(field of fields;track field.key){
            <label>{{field.label}} ({{field.unit}})
              <input type="number" [min]="field.min" [max]="field.max" required [disabled]="!config().detection" [value]="config()[field.key]" (change)="savePresence(field.key,$event)">
            </label>
          }
        </fieldset>
        <small role="status">{{sensorError()|| (device.updating()?'Saving...':'Arrival and departure delays filter brief movements.')}}</small>
        <h3>On this browser</h3>
        @for(option of options;track option.key){
          <label>{{option.label}}<input type="checkbox" [disabled]="!config().detection" [checked]="option.enabled" (change)="change(option,$event)"></label>
          <small>{{option.hint}}</small>
        }
      </section>
    </aside>
  </div>
</main>`,
  styles:[`
    main{max-width:1140px;margin:auto;padding:32px 4vw 60px}
    header,p,label{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}
    header{margin-bottom:26px}h1{font-size:clamp(32px,5vw,46px);margin-top:6px}
    .layout{display:grid;grid-template-columns:minmax(0,2fr) minmax(290px,1fr);gap:20px}
    section{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:20px;margin-bottom:16px}
    h2{margin:0 0 14px;font-size:25px}h3{border-top:1px solid var(--line);padding-top:18px;color:var(--gold)}
    small{color:var(--muted);line-height:1.55;overflow-wrap:anywhere}
    fieldset{border:none;min-width:0;padding:0;margin:0}
    label{margin:16px 0 6px}input[type=number]{width:78px;padding:6px}
    input[type=checkbox]{width:20px;height:20px}strong{color:var(--gold)}.live{color:#a8e4ac}
    @media(max-width:850px){.layout{grid-template-columns:100%}}
  `]
})
export class Arduino {
  device=inject(DeviceLink);
  sensorError=signal('');
  options=[
    {key:'hat-auto-mic',label:'Automatic microphone',hint:'Starts listening on arrival while Chat is visible in voice mode.'},
    {key:'hat-auto-visitor',label:'Automatic new visitor',hint:'Clears chat after departure and keeps game progress.'}
  ].map(o=>({...o,enabled:localStorage.getItem(o.key)!=='false'}));
  change(option:{key:string;enabled:boolean},event:Event){
    option.enabled=(event.target as HTMLInputElement).checked;
    localStorage.setItem(option.key,String(option.enabled));
  }
  back(event:Event){
    if(window.opener&&!window.opener.closed){event.preventDefault();window.opener.focus();window.close();}
  }
  config=computed<PresenceSettings>(()=>this.device.status()?.presence??{detection:false,distance:100,arrival:2,departure:5});
  fields=[
    {key:'distance',label:'Detection distance',min:2,max:250,unit:'cm'},
    {key:'arrival',label:'Arrival delay',min:0,max:60,unit:'sec'},
    {key:'departure',label:'Departure delay',min:0,max:60,unit:'sec'}
  ] as const;
  savePresence(key:keyof PresenceSettings,event:Event){
    const input=event.target as HTMLInputElement;
    this.sensorError.set('');
    if(!input.validity.valid){
      this.sensorError.set('Enter a whole number from '+input.min+' to '+input.max+'.');
      input.value=String(this.config()[key]);
      return;
    }
    const value=key==='detection'?input.checked:input.valueAsNumber;
    void this.device.configure({...this.config(),[key]:value}).then(()=>{
      if(key==='detection')input.checked=this.config().detection;
      else input.value=String(this.config()[key]);
    });
  }

}
