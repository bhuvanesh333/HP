/** Ordered updates prevent a delayed start from overwriting a newer stop. */
export class TalkingReporter {
  private talking=0;
  private sequence=0;
  private pending=false;
  private sending=false;
  private heartbeat?:ReturnType<typeof setInterval>;

  constructor(private send:(talking:number,sequence:number)=>Promise<unknown>){}

  setTalking(playing:boolean){
    const talking=Number(playing);
    if(talking===this.talking)return;
    this.talking=talking;
    if(this.heartbeat)clearInterval(this.heartbeat);
    this.heartbeat=playing?setInterval(()=>this.report(),1000):undefined;
    this.report();
  }

  private report(){this.pending=true;void this.flush();}

  private async flush(){
    if(this.sending)return;
    this.sending=true;
    try{
      while(this.pending){
        this.pending=false;
        try{await this.send(this.talking,++this.sequence);}
        catch{/* The next heartbeat retries; the server expires disconnected playback. */}
      }
    }finally{this.sending=false;}
  }

  destroy(){
    this.setTalking(false);
    if(this.heartbeat)clearInterval(this.heartbeat);
  }
}
