export class ReplySpeaker {
  id=localStorage.getItem('hat-speaker')||'';
  label=localStorage.getItem('hat-speaker-label')||'';
  private pending=new WeakMap<HTMLAudioElement,Promise<void>>();

  select(id:string,label:string){
    this.id=id==='default'?'':id;
    this.label=this.id?label:'';
    localStorage.setItem('hat-speaker',this.id);
    localStorage.setItem('hat-speaker-label',this.label);
  }

  reconcile(devices:MediaDeviceInfo[]){
    if(!this.id)return;
    const outputs=devices.filter(d=>d.kind==='audiooutput');
    const current=outputs.find(d=>d.deviceId===this.id);
    if(current){
      if(current.label!==this.label)this.select(current.deviceId,current.label);
      return;
    }
    // Browsers can assign a new opaque ID after a Bluetooth reconnect.
    const matches=outputs.filter(d=>this.label && d.label===this.label);
    if(matches.length===1)this.select(matches[0].deviceId,this.label);
  }

  route(player:HTMLAudioElement):Promise<void>{
    const active=this.pending.get(player);
    if(active)return active;
    const task=this.apply(player).finally(()=>this.pending.delete(player));
    this.pending.set(player,task);
    return task;
  }

  private async apply(player:HTMLAudioElement){
    let retried=false;
    while((player.sinkId||'')!==this.id){
      if(!player.setSinkId)throw Error('Speaker selection requires Chrome or Edge on localhost or HTTPS. You can also choose System default.');
      const target=this.id;
      try{
        await player.setSinkId(target);
        if(target===this.id)return;
      }catch(error:any){
        if(target!==this.id)continue;
        if(!retried && ['AbortError','NotFoundError'].includes(error.name)){
          retried=true;
          await new Promise(resolve=>setTimeout(resolve,350));
          this.reconcile(await navigator.mediaDevices.enumerateDevices());
          continue;
        }
        const name=this.label||'Selected speaker';
        if(error.name==='NotAllowedError')throw Error('Browser denied speaker access. Allow microphone access, then select the speaker again.');
        if(error.name==='NotFoundError')throw Error(name+' is disconnected. Refresh devices and select the stereo output.');
        throw Error('Could not switch to '+name+' ('+error.name+'). Try System default with the Bluetooth speaker selected in Windows.');
      }
    }
  }
}

// A short, quiet chime, played through the same HTML audio path as replies.
export function testTone(){
  const rate=16000, samples=8000;
  const data=new ArrayBuffer(44+samples*2);
  const view=new DataView(data);
  const tag=(at:number,value:string)=>[...value].forEach((c,i)=>view.setUint8(at+i,c.charCodeAt(0)));
  tag(0,'RIFF');tag(8,'WAVEfmt ');tag(36,'data');
  for(const [offset,value] of [[4,data.byteLength-8],[16,16],[24,rate],[28,rate*2],[40,samples*2]])
    view.setUint32(offset,value,true);
  for(const [offset,value] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(offset,value,true);
  for(let i=0;i<samples;i++){
    const value=Math.sin(2*Math.PI*523*i/rate)*Math.sin(Math.PI*i/samples);
    view.setInt16(44+i*2,value*4200,true);
  }
  return new Blob([data],{type:'audio/wav'});
}
