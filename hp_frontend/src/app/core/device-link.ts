import { Injectable, inject, signal, OnDestroy } from '@angular/core';
import { ChatStore } from './chat-store';
import { TalkingReporter } from './talking-reporter';

interface DeviceStatus {
  enabled:boolean;
  connected:boolean;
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
  private timer=setInterval(()=>void this.refresh(),2000);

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
    try{
      const status=await this.store.request<DeviceStatus>('GET','/device/status',undefined,2500);
      if(!this.destroyed)this.status.set(status);
    }catch{if(!this.destroyed)this.status.set(null);}
    finally{this.polling=false;}
  }

  ngOnDestroy(){this.destroyed=true;clearInterval(this.timer);this.reporter.destroy();}
}
