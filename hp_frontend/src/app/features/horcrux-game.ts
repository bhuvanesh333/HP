import { Component, HostListener, OnInit, inject, input, output, signal } from '@angular/core';
import { ChatStore } from '../core/chat-store';

export interface Named {id:string;name:string}
export interface Catalogue {horcruxes:Named[];weapons:Named[]}
export const ICONS:Record<string,string>={
  diary:'📖',ring:'💍',locket:'📿',cup:'🏆',diadem:'👑',harry:'⚡',nagini:'🐍',
  fang:'🦷',sword:'🗡️',fiendfyre:'🔥',avada:'💀',
};
interface Drag {weapon:string;startX:number;startY:number;x:number;y:number;moved:boolean}

/** Drag a weapon onto each Horcrux. One wrong match brings every life back. */
@Component({
  selector:'app-horcrux-game',
  template:`
<div role="dialog" aria-modal="true" [attr.aria-label]="house()+' destroys the Horcruxes'">
  <h2>{{house()}} &middot; Destroy the Horcruxes</h2>
  <p class="help" role="status" [class.wrong]="wrong()">{{message()}}</p>
  <ul class="lives">
    @for(item of catalogue().horcruxes;track item.id){
      <li><button [attr.data-horcrux]="item.id" [class.dead]="killed().includes(item.id)" [class.over]="over()===item.id"
        [disabled]="killed().includes(item.id)" (click)="tapHorcrux(item.id)">
        <span aria-hidden="true">{{icons[item.id]}}</span>{{item.name}}
        <small>{{killed().includes(item.id)?'Destroyed':'Alive'}}</small></button></li>
    }
  </ul>
  <ul class="weapons">
    @for(item of catalogue().weapons;track item.id){
      <li><button [class.selected]="selected()===item.id" [attr.aria-pressed]="selected()===item.id"
        (pointerdown)="grab($event,item.id)" (click)="pick($event,item.id)">
        <span aria-hidden="true">{{icons[item.id]}}</span>{{item.name}}</button></li>
    }
  </ul>
  <button class="close" (click)="closed.emit()">Close</button>
  @if(drag();as held){
    @if(held.moved){<span class="ghost" aria-hidden="true" [style.left.px]="held.x" [style.top.px]="held.y">{{icons[held.weapon]}}</span>}
  }
</div>`,
  styles:`
:host{position:absolute;inset:0;z-index:2;display:grid;place-items:center;background:#04081af2;user-select:none}
div{width:min(94vw,1500px);max-height:96vh;overflow:auto}
h2{font:clamp(24px,5vmin,52px) var(--serif);text-transform:capitalize;margin:0}
.help{font:clamp(16px,2.6vmin,28px)/1.4 var(--serif);color:#ffe2a1;margin:1vmin 0 2vmin;min-height:1.4em}
.help.wrong{color:#ff9d8a}
ul{list-style:none;margin:0;padding:0;display:grid;gap:1vw}
.lives{grid-template-columns:repeat(7,minmax(0,1fr))}
.weapons{grid-template-columns:repeat(4,minmax(0,1fr));margin:4vmin auto 2vmin;max-width:1100px}
button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.3em;width:100%;height:100%;box-sizing:border-box;font:clamp(14px,2vmin,24px)/1.25 var(--serif);color:#fff7da;background:#0b1631;border:2px solid #c9a86980;border-radius:14px;padding:2vmin .6vw;cursor:pointer}
button span{display:block;font-size:clamp(34px,7.5vmin,84px);line-height:1.25;pointer-events:none}
small{display:block;font:.75em system-ui;color:#9df0b8;margin-top:.5em}
.over{border-color:#ffda90;background:#24345f}
.dead{opacity:.55;filter:grayscale(1);cursor:default}
.dead small{color:#ff9d8a}
.weapons button{touch-action:none;cursor:grab;background:#33240c}
.selected{border-color:#ffda90;box-shadow:0 0 18px #ffda9080}
.close{display:inline-flex;width:auto;height:auto;font:16px system-ui;padding:.6em 2em}
.ghost{position:fixed;font-size:clamp(44px,9vmin,100px);transform:translate(-50%,-50%);pointer-events:none;z-index:3}
@media(max-width:900px){.lives{grid-template-columns:repeat(4,minmax(0,1fr))}}
`,
})
export class HorcruxGame implements OnInit {
  readonly house=input.required<string>();
  readonly catalogue=input.required<Catalogue>();
  readonly already=input<string[]>([]);
  readonly closed=output<void>();
  readonly won=output<void>();
  readonly icons=ICONS;
  readonly killed=signal<string[]>([]);
  readonly selected=signal('');
  readonly over=signal('');
  readonly drag=signal<Drag|null>(null);
  readonly wrong=signal(false);
  readonly message=signal('Drag the right weapon onto each Horcrux. One mistake brings every life back.');
  private store=inject(ChatStore);
  private busy=false;
  private dragged=false;

  ngOnInit(){this.killed.set(this.already());}

  grab(event:PointerEvent,weapon:string){
    if(event.button||this.drag())return;
    this.dragged=false;
    // Touch keeps sending events to the pressed button, which is what the document listeners need.
    this.drag.set({weapon,startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,moved:false});
  }

  @HostListener('document:pointermove',['$event'])
  move(event:PointerEvent){
    const held=this.drag();
    if(!held)return;
    const moved=held.moved||Math.hypot(event.clientX-held.startX,event.clientY-held.startY)>8;
    this.drag.set({...held,x:event.clientX,y:event.clientY,moved});
    this.over.set(moved?this.target(event):'');
  }

  @HostListener('document:pointerup',['$event'])
  drop(event:PointerEvent){
    const held=this.drag();
    if(!held)return;
    const target=held.moved?this.target(event):'';
    this.dragged=held.moved;
    this.cancel();
    if(target)void this.strike(target,held.weapon);
  }

  @HostListener('document:pointercancel')
  cancel(){this.drag.set(null);this.over.set('');}

  @HostListener('document:keydown.escape')
  escape(){this.closed.emit();}

  private target(event:PointerEvent){
    const button=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLButtonElement>('[data-horcrux]');
    return button&&!button.disabled?button.dataset['horcrux']!:'';
  }

  /** Tapping a weapon, then a Horcrux, works too. This also covers the keyboard. */
  pick(event:MouseEvent,weapon:string){
    if(this.dragged&&event.detail){this.dragged=false;return;}
    this.selected.set(this.selected()===weapon?'':weapon);
  }

  tapHorcrux(id:string){
    const weapon=this.selected();
    if(weapon)void this.strike(id,weapon);
  }

  private async strike(horcrux:string,weapon:string){
    if(this.busy)return;
    this.busy=true;
    this.selected.set('');
    try{
      const {team,correct}=await this.store.request<{team:{challenge_3:{status:string;killed:string[]}};correct:boolean}>(
        'POST','/chat/treasure-hunt/horcruxes/'+this.house(),{horcrux,weapon},8000);
      this.killed.set(team.challenge_3.killed);
      this.wrong.set(!correct);
      const left=this.catalogue().horcruxes.length-team.challenge_3.killed.length;
      this.message.set(correct?`Destroyed! ${left} ${left===1?'life':'lives'} left.`:'Wrong weapon! All seven lives are back. Start again.');
      if(team.challenge_3.status==='completed')this.won.emit();
    }catch(error:any){
      this.wrong.set(true);
      this.message.set(error.error?.error?.message||'Connection lost. Try that match again.');
    }finally{this.busy=false;}
  }
}
