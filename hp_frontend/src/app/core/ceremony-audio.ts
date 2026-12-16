let ceremonyBytes:Promise<ArrayBuffer>|undefined;

async function loadCeremony(){
  ceremonyBytes??=fetch(new URL('audio/sorting-ceremony.wav',document.baseURI)).then(response=>{
    if(!response.ok)throw new Error('Unable to load ceremony audio');
    return response.arrayBuffer();
  }).catch(error=>{ceremonyBytes=undefined;throw error;});
  return (await ceremonyBytes).slice(0);
}

// One file keeps autoplay, pause, seeking and replay consistent across both parts.
export async function appendCeremony(speech:Blob):Promise<Blob>{
  const decoder=new OfflineAudioContext(2,1,44100);
  const [voice,ceremony]=await Promise.all([
    speech.arrayBuffer().then(bytes=>decoder.decodeAudioData(bytes)),
    loadCeremony().then(bytes=>decoder.decodeAudioData(bytes)),
  ]);
  const output=new OfflineAudioContext(2,voice.length+ceremony.length,44100);
  const announcement=output.createBufferSource();announcement.buffer=voice;
  announcement.connect(output.destination);announcement.start();
  const ending=output.createBufferSource();ending.buffer=ceremony;
  ending.connect(output.destination);ending.start(voice.duration);
  return encodeWav(await output.startRendering());
}

function encodeWav(buffer:AudioBuffer):Blob{
  const channels=buffer.numberOfChannels;
  const dataSize=buffer.length*channels*2;
  const bytes=new ArrayBuffer(44+dataSize),view=new DataView(bytes);
  const writeText=(offset:number,text:string)=>{
    for(let index=0;index<text.length;index++)view.setUint8(offset+index,text.charCodeAt(index));
  };
  writeText(0,'RIFF');view.setUint32(4,36+dataSize,true);writeText(8,'WAVE');writeText(12,'fmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels,true);
  view.setUint32(24,buffer.sampleRate,true);view.setUint32(28,buffer.sampleRate*channels*2,true);
  view.setUint16(32,channels*2,true);view.setUint16(34,16,true);writeText(36,'data');view.setUint32(40,dataSize,true);
  const samples=Array.from({length:channels},(_,channel)=>buffer.getChannelData(channel));
  let offset=44;
  for(let frame=0;frame<buffer.length;frame++)for(const channel of samples){
    const value=Math.max(-1,Math.min(1,channel[frame]));
    view.setInt16(offset,Math.round(value*(value<0?32768:32767)),true);offset+=2;
  }
  return new Blob([bytes],{type:'audio/wav'});
}
