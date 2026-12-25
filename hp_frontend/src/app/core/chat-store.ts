import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../environments/environment';

@Injectable({providedIn:'root'})
export class ChatStore {
  private http=inject(HttpClient);
  private token=signal(sessionStorage.getItem('hat-token')||'');
  signedIn=signal(false);error=signal('');pending=signal(0);

  openHeadset(){return this.openSocket('/api/v1/headset');}
  openSpeechMonitor(){return this.openSocket('/api/v1/device/levels?monitor=true&speech=true');}
  openLevels(monitor=false){return this.openSocket('/api/v1/device/levels'+(monitor?'?monitor=true':''));}
  private openSocket(path:string){
    const url=new URL(path,location.href);
    url.protocol=location.protocol==='https:'?'wss:':'ws:';
    const socket=new WebSocket(url);
    socket.onopen=()=>socket.send(this.token());
    return socket;
  }

  private headers(){return new HttpHeaders({Authorization:`Bearer ${this.token()}`});}
  async request<T>(method:string,path:string,body?:unknown,timeoutMs?:number):Promise<T>{
    try{
      const request=this.http.request<T>(method,environment.apiUrl+path,{body,headers:this.headers()});
      return await firstValueFrom(timeoutMs?request.pipe(timeout(timeoutMs)):request);
    }catch(error){
      if(error instanceof HttpErrorResponse){
        const message=error.error?.error?.message||error.message;
        console.error(`[API] ${method} ${path} (HTTP ${error.status}): ${message}`);
      }
      throw error;
    }
  }
  async run<T>(work:()=>Promise<T>):Promise<T|undefined>{
    this.pending.update(n=>n+1);this.error.set('');
    try{return await work();}
    catch(e:any){this.error.set(e?.error?.error?.message||'Unable to connect. Please retry.');return undefined;}
    finally{this.pending.update(n=>n-1);}
  }
  async restore(){if(this.token())await this.login(this.token());}
  async login(token:string){
    this.token.set(token.trim());
    const result=await this.run(()=>this.request<{authenticated:boolean}>('GET','/chat/session'));
    if(result?.authenticated){sessionStorage.setItem('hat-token',this.token());this.signedIn.set(true);}
    else{this.logout();}
  }
  logout(){this.token.set('');sessionStorage.removeItem('hat-token');this.signedIn.set(false);}
  async fetchAudio(id:string):Promise<Blob>{
    return this.fetchBlob('/audio/files/'+encodeURIComponent(id));
  }
  async fetchBlob(path:string):Promise<Blob>{
    try{
      return await firstValueFrom(this.http.get(environment.apiUrl+path,{headers:this.headers(),responseType:'blob'}));
    }catch(error){
      // Angular leaves the server's JSON message inside a Blob here.
      if(error instanceof HttpErrorResponse&&error.error instanceof Blob){
        const body=await error.error.text().then(JSON.parse).catch(()=>null);
        throw new HttpErrorResponse({error:body,status:error.status,statusText:error.statusText,url:error.url??undefined});
      }
      throw error;
    }
  }
}
