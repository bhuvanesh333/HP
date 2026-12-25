export class Microphone {
  private stream?:MediaStream;
  private context?:AudioContext;
  private processor?:AudioWorkletNode;
  private closed=false;

  async start(receive:(event:MessageEvent)=>void, disconnected:()=>void, deviceId=''){
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Open Chat on localhost or HTTPS to enable the microphone.');
    const context=this.context=new AudioContext({sampleRate:16000});
    await context.resume();
    if(this.closed)return;
    const stream=await navigator.mediaDevices.getUserMedia({
      audio:{...(deviceId?{deviceId:{exact:deviceId}}:{}),channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}
    });
    if(this.closed){stream.getTracks().forEach(track=>track.stop());return;}
    this.stream=stream;
    stream.getAudioTracks()[0].onended=disconnected;
    await context.audioWorklet.addModule('/speech.js');
    if(this.closed)return;
    const node=this.processor=new AudioWorkletNode(context,'speech');
    node.port.onmessage=receive;
    node.onprocessorerror=disconnected;
    context.createMediaStreamSource(stream).connect(node).connect(context.destination);
  }
  listen(value:boolean){this.processor?.port.postMessage(value);}
  close(){
    this.closed=true;
    this.processor?.port.close();
    this.processor?.disconnect();
    this.stream?.getTracks().forEach(track=>track.stop());
    void this.context?.close();
  }
}
