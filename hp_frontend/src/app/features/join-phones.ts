import { Component, OnDestroy, inject, output, signal } from '@angular/core';
import { ChatStore } from '../core/chat-store';

interface Join {house:string;joined:number;limit:number;seconds:number;origin:string;image:string}

/** Projector panel: a house scans its Join QR so its phones can scan that house's codes. */
@Component({
  selector:'app-join-phones',
  template:`
@if(error()){<p role="alert">{{error()}}</p>}
@for(item of joins();track item.house){
  <section [attr.data-house]="item.house" role="region" [attr.aria-label]="'Join '+item.house">
    <h2>{{item.house}}</h2>
    <p>Only <b>{{item.house}}</b> phones: join the event Wi-Fi, then scan now.</p>
    <img [src]="item.image" [alt]="'Join QR code for '+item.house">
    <strong role="status">{{item.joined}} of {{item.limit}} phones joined</strong>
    <small>{{item.seconds}} seconds left &middot; {{item.origin}}</small>
    <button (click)="close(item.house)">Done</button>
  </section>
}
<button class="other" (click)="progress.emit()">House progress</button>`,
  styles:`
:host{position:absolute;inset:0;z-index:2;display:flex;flex-wrap:wrap;align-content:center;justify-content:center;gap:2vw;overflow:auto;background:#04081ae6}
section{width:clamp(16rem,22vw,24rem);box-sizing:border-box;padding:1.4rem;text-align:center;background:#0b1631;border:1px solid #c9a86980;border-top:6px solid var(--house);border-radius:16px;font:1rem/1.45 system-ui;letter-spacing:0;text-transform:none}
[data-house=gryffindor]{--house:#d3433b}[data-house=hufflepuff]{--house:#f0c33c}
[data-house=ravenclaw]{--house:#5b93e6}[data-house=slytherin]{--house:#3fae72}
h2{font:2rem var(--serif);margin:0;text-transform:capitalize}
p{margin:.5rem 0 1rem}b{text-transform:capitalize}
img{display:block;width:min(100%,38vh);margin:0 auto 1rem;border-radius:8px}
strong{display:block;font-size:1.3rem;color:#ffda90}
small{display:block;margin:.3rem 0 1rem;opacity:.8;overflow-wrap:anywhere}
button{padding:.6em 2em;font-size:1rem;color:#16203e;background:#ffda90;border:0;border-radius:6px;cursor:pointer}
.other{position:absolute;right:3%;top:4%;color:#fff7da;background:#0b1631;border:1px solid #c9a86980}
`,
})
export class JoinPhones implements OnDestroy {
  private store=inject(ChatStore);
  readonly joins=signal<Join[]>([]);
  readonly error=signal('');
  /** Lets another house use the board while this code stays open. */
  readonly progress=output<void>();
  private timer?:ReturnType<typeof setTimeout>;
  private destroyed=false;

  constructor(){void this.poll();}

  private async poll(){
    await this.load();
    if(!this.destroyed)this.timer=setTimeout(()=>void this.poll(),1000);
  }

  private async load(){
    try{
      const joins=await this.store.request<Join[]>('GET','/chat/treasure-hunt/join',undefined,5000);
      if(this.destroyed)return;
      this.joins.set(joins);
      this.error.set('');
    }catch(error:any){this.error.set(error.error?.error?.message||'Connection lost. Trying again.');}
  }

  async close(house:string){
    try{await this.store.request('DELETE','/chat/treasure-hunt/join/'+house,undefined,5000);}
    catch{/* The code also closes by itself when its time ends. */}
    await this.load();
  }

  ngOnDestroy(){this.destroyed=true;clearTimeout(this.timer);}
}
