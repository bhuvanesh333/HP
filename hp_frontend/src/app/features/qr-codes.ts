import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ChatStore } from '../core/chat-store';

interface Place {id:string;name:string;location:string}
interface Setup {origin:string;houses:Record<string,Place[]>}
interface Code extends Place {url:string;file:string}

/** Organizer page: make, check, download and print every QR code, one house at a time. */
@Component({
  selector:'app-qr-codes',
  imports:[ReactiveFormsModule],
  template:`
<main>
  <header>
    <div><span class="eyebrow">Treasure hunt</span><h1>QR codes</h1></div>
    <a href="/chat" (click)="back($event)">&larr; Back to Chat</a>
  </header>
  <section class="setup">
    <h2>1. Generate</h2>
    <p class="muted">Connect this PC to the event Wi-Fi first. Phones must use the same Wi-Fi. The address is filled in for you.</p>
    <form (submit)="$event.preventDefault();generate()">
      <label for="qr-address">Phone address</label>
      <input id="qr-address" type="url" [formControl]="address" placeholder="http://192.168.1.100:4020">
      <button class="primary" [disabled]="loading()||!address.value.trim()">{{loading()?'Please wait…':'Generate QR codes'}}</button>
    </form>
  </section>
  @if(houses().length){
    <section class="codes">
      <h2>2. Choose a house, then print or download</h2>
      <nav aria-label="Houses">
        @for(name of houses();track name){
          <button [attr.data-house]="name" [attr.aria-pressed]="house()===name" (click)="house.set(name)">{{name}}</button>
        }
      </nav>
      <div class="actions">
        <button class="primary" (click)="print()">Print {{house()}}</button>
        <button [disabled]="loading()" (click)="downloadZip(house())">Download {{house()}} (ZIP)</button>
        <button [disabled]="loading()" (click)="downloadZip('')">Download all houses (ZIP)</button>
      </div>
      <h2 class="team" [attr.data-house]="house()">{{house()}} &middot; {{shown().length}} QR codes</h2>
      <ul>
        @for(code of shown();track code.url){
          <li>
            <h3>{{code.id==='dobby'?'Challenge 2':'Challenge 3'}} &middot; {{code.name}}</h3>
            <img [src]="code.url" [alt]="house()+' '+code.name+' QR code'">
            <p><b>Hide here:</b> {{code.location||'Not set'}}</p>
            <a [href]="code.url" [download]="code.file">Download PNG</a>
          </li>
        }
      </ul>
    </section>
  }
</main>`,
  styles:`
main{max-width:1200px;margin:auto;padding:32px 4vw 60px}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:26px}
h1{font-size:clamp(32px,5vw,46px);margin-top:6px}
section{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:22px;margin-bottom:18px}
h2{margin:0 0 10px;font-size:24px}
form,nav,.actions{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
input{flex:1 1 240px;min-width:0;min-height:42px;padding:8px 12px;border:1px solid var(--line);border-radius:5px;background:#101914;color:var(--text)}
nav{margin:14px 0}
nav button{flex:1 1 130px;font-size:17px;border-top:4px solid var(--house)}
nav button[aria-pressed=true]{border-color:var(--house);background:#3d4c38;font-weight:650}
[data-house=gryffindor]{--house:#d3433b}[data-house=hufflepuff]{--house:#f0c33c}
[data-house=ravenclaw]{--house:#5b93e6}[data-house=slytherin]{--house:#3fae72}
nav button,.actions button,.team{text-transform:capitalize}
.team{margin:24px 0 12px;padding-left:12px;border-left:5px solid var(--house)}
ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px}
li{display:flex;flex-direction:column;align-items:center;text-align:center;padding:16px;border:1px solid var(--line);border-radius:12px;background:var(--panel-light)}
h3{margin:0 0 12px;font-size:16px}
img{width:100%;max-width:210px;border-radius:6px}
li p{margin:12px 0;line-height:1.45;flex:1}
@media print{
  main{padding:0;max-width:none}
  header,.setup,nav,.actions,.codes>h2:not(.team),li a{display:none}
  section,li{background:none;border-color:#999;color:#000}
  section{border:0;padding:0;margin:0}
  .team{color:#000;margin-top:0}
  ul{grid-template-columns:1fr 1fr;gap:6mm}
  li{break-inside:avoid;border-style:dashed;border-radius:0;padding:4mm}
  img{max-width:none;width:70mm}
  h3,li p{margin:2mm 0;font-size:11pt}
}
`,
})
export class QrCodes implements OnDestroy {
  private store=inject(ChatStore);
  readonly address=new FormControl('',{nonNullable:true});
  readonly loading=signal(false);
  readonly house=signal('gryffindor');
  readonly codes=signal<Record<string,Code[]>>({});
  readonly houses=computed(()=>Object.keys(this.codes()));
  readonly shown=computed(()=>this.codes()[this.house()]??[]);
  private destroyed=false;

  constructor(){
    // Codes on screen must always match the address in the box.
    this.address.valueChanges.subscribe(()=>this.clear());
    void this.suggestAddress();
  }

  private setup(){return this.store.request<Setup>('GET','/chat/treasure-hunt/qr');}

  private async suggestAddress(){
    try{
      const {origin}=await this.setup();
      if(!this.address.dirty)this.address.setValue(origin);
    }catch{/* The organizer can type the address. */}
  }

  /** Lock the address while codes for it are being made. */
  private async withAddress<T>(work:(origin:string)=>Promise<T>){
    const origin=this.address.value.trim();
    if(!origin||this.loading())return undefined;
    this.loading.set(true);
    this.address.disable({emitEvent:false});
    const result=await this.store.run(()=>work(encodeURIComponent(origin)));
    this.address.enable({emitEvent:false});
    this.loading.set(false);
    return this.destroyed?undefined:result;
  }

  async generate(){
    const made=await this.withAddress(async origin=>{
      const {houses}=await this.setup(); // Read again, so edited hiding places show up.
      return Promise.all(Object.entries(houses).map(async([house,places])=>({house,items:await Promise.all(
        places.map(async place=>({place,blob:await this.store.fetchBlob(`/chat/treasure-hunt/qr/${house}?item=${place.id}&origin=${origin}`)})))})));
    });
    if(!made)return;
    this.clear();
    this.codes.set(Object.fromEntries(made.map(({house,items})=>[house,items.map(({place,blob})=>
      ({...place,url:URL.createObjectURL(blob),file:`${house}-${place.id}.png`}))])));
  }

  /** An empty house name downloads every house, one folder each. */
  async downloadZip(house:string){
    const zip=await this.withAddress(origin=>
      this.store.fetchBlob(`/chat/treasure-hunt/qr-zip?origin=${origin}${house?'&house='+house:''}`));
    if(!zip)return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(zip);
    link.download=(house||'all-houses')+'-qr-codes.zip';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  }

  print(){window.print();}

  back(event:Event){
    if(window.opener&&!window.opener.closed){event.preventDefault();window.opener.focus();window.close();}
  }

  private clear(){
    for(const code of Object.values(this.codes()).flat())URL.revokeObjectURL(code.url);
    this.codes.set({});
  }

  ngOnDestroy(){this.destroyed=true;this.clear();}
}
