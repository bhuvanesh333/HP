import { Injectable, inject, signal, OnDestroy } from '@angular/core';
import { ChatStore } from './chat-store';
import { TalkingReporter } from './talking-reporter';

export interface PresenceSettings {detection:boolean;distance:number;arrival:number;departure:number}
interface DeviceStatus {
  revision:number;
  sensor_live:boolean;
  presence:PresenceSettings;
  enabled:boolean;
  connected:boolean;
  nearby:boolean;
  talking:number;
  last_message:string|null;
  message_id:number;
}

@Injectable()
export class DeviceLink implements OnDestroy {
  private store=inject(ChatStore);
  status=signal<DeviceStatus|null>(null);
  private clientId=this.newId();
  private destroyed=false;
  private polling=false;
  private reporter=new TalkingReporter((talking,sequence)=>
    this.store.request('POST','/device/playback',{client_id:this.clientId,sequence,talking},2500));
  private timer?:ReturnType<typeof setTimeout>;
  private version=0;
  updating=signal(false);

  async configure(settings:PresenceSettings){
    this.updating.set(true);
    try{
      const status=await this.store.request<DeviceStatus>('PATCH','/device/status',settings,5000);
      this.version++;
      this.status.set(status);
    }catch{this.store.error.set('Could not save sensor settings. Please retry.');}
    finally{this.updating.set(false);}
  }

  constructor(){void this.refresh();}

  setTalking(playing:boolean){this.reporter.setTalking(playing);}

  private newId(){
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
    const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }

  private async refresh(){
    if(this.polling||this.destroyed)return;
    this.polling=true;
    const version=this.version;
    const revision=this.status()?.revision;
    const path='/device/status'+(revision===undefined?'':'?after='+revision);
    try{
      const status=await this.store.request<DeviceStatus>('GET',path,undefined,5000);
      if(!this.destroyed&&version===this.version)this.status.set(status);
    }catch{if(!this.destroyed&&version===this.version)this.status.set(null);}
    finally{
      this.polling=false;
      if(!this.destroyed)this.timer=setTimeout(()=>void this.refresh(),this.status()?.revision===undefined?2000:120);
    }
  }

  ngOnDestroy(){this.destroyed=true;clearTimeout(this.timer);this.reporter.destroy();}
}
