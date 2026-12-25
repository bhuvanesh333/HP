export class Headset {
  private last=-Infinity;
  private active=false;
  private socket?:WebSocket;
  private actions:MediaSessionAction[]=[];

  constructor(private toggle:()=>void,private status:(message:string)=>void){}

  private press=()=>{
    if(!this.active||document.hidden)return;
    const now=performance.now();
    if(now-this.last<350)return;
    this.last=now;
    this.toggle();
  };

  private key=(event:KeyboardEvent)=>{
    if(!['MediaPlayPause','MediaPlay','MediaPause'].includes(event.key))return;
    event.preventDefault();
    if(!event.repeat)this.press();
  };

  enable(connect:()=>WebSocket){
    if(this.active)return;
    this.active=true;
    document.addEventListener('keydown',this.key);
    for(const action of ['play','pause','togglemicrophone'] as MediaSessionAction[]){
      try{
        navigator.mediaSession.setActionHandler(action,this.press);
        this.actions.push(action);
      }catch{ /* This browser may support only play and pause. */ }
    }
    this.status('Browser controls only. Keep Chat visible.');
    if(!['localhost','127.0.0.1'].includes(location.hostname))return;
    const socket=this.socket=connect();
    socket.onmessage=event=>{
      if(socket!==this.socket)return;
      if(event.data==='ready')this.status('Windows play/pause connected. Keep Chat visible.');
      if(event.data==='toggle')this.press();
    };
    socket.onclose=()=>{
      if(socket===this.socket)this.status('Browser controls only. Keep Chat visible.');
    };
  }

  disable(){
    this.active=false;
    this.last=-Infinity;
    document.removeEventListener('keydown',this.key);
    for(const action of this.actions)navigator.mediaSession.setActionHandler(action,null);
    this.actions=[];
    this.socket?.close();
    this.socket=undefined;
    this.status('');
  }
}
