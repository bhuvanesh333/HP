import { test, expect } from '@playwright/test';

const wav=Buffer.alloc(16044);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(16000,40);

test('free talk keeps two exchanges and starts fresh for a new visitor',async({page})=>{
 await page.addInitScript(()=>{(window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};});
 const requests:any[]=[];
 await page.route('**/api/v1/chat/audio',async route=>{
   requests.push(route.request().postDataJSON());
   await route.fulfill({json:{response:`Magical joke ${requests.length}`,audio_id:`visitor-${requests.length}.wav`}});
 });
 await page.route('**/api/v1/audio/files/visitor-*.wav',route=>route.fulfill({contentType:'audio/wav',body:wav}));
 await page.goto('/');await page.getByLabel('Administrator token').fill('browser-test-admin');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 for(let turn=1;turn<=4;turn++){
   await page.getByLabel('Message',{exact:true}).fill(`Visitor message ${turn}`);
   await page.getByRole('button',{name:'Send',exact:true}).click();
   await expect(page.getByLabel('Audio reply')).toHaveCount(turn);
   await expect(page.getByRole('button',{name:'New visitor',exact:true})).toBeEnabled();
 }
 expect(requests[3].history).toEqual([
   {participant:'Visitor message 2',response:'Magical joke 2'},
   {participant:'Visitor message 3',response:'Magical joke 3'},
 ]);
 await page.getByRole('button',{name:'New visitor',exact:true}).click();
 await expect(page.getByLabel('Audio reply')).toHaveCount(0);
 await expect(page.getByLabel('Message',{exact:true})).toHaveValue('');
 await page.getByLabel('Message',{exact:true}).fill('Hello from the next visitor');
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByLabel('Audio reply')).toHaveCount(1);
 expect(requests[4].history).toEqual([]);
});

test('chat returns playable, downloadable audio without connecting hardware',async({page})=>{
 await page.addInitScript(()=>{(window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};});
 // A valid silent WAV exercises the browser player without paid provider requests.

 const requests:any[]=[];let fail=false;
 const consoleErrors:string[]=[];
 page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
 await page.route('**/api/v1/chat/audio',async route=>{
   requests.push(route.request().postDataJSON());
   if(fail){await route.fulfill({status:502,json:{error:{message:'Groq error (HTTP 429): rate_limit_exceeded; Daily token limit reached.'}}});return;}
   await route.fulfill({json:{response:'Hello from the assistant.',audio_id:`reply-${requests.length}.wav`}});
 });
 await page.route('**/api/v1/audio/files/reply-*.wav',route=>route.fulfill({contentType:'audio/wav',body:wav}));
 await page.goto('/');await page.getByLabel('Administrator token').fill('browser-test-admin');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page).toHaveURL(/\/chat$/);
 await expect(page.locator('nav,aside')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Send',exact:true})).toBeDisabled();
 await page.getByLabel('Message',{exact:true}).fill('Hello');await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByLabel('Audio reply')).toHaveCount(1);
 await expect.poll(()=>page.getByLabel('Audio reply').evaluate((el:HTMLAudioElement)=>el.readyState)).toBeGreaterThanOrEqual(2);
 await expect.poll(()=>page.getByLabel('Audio reply').evaluate((el:HTMLAudioElement)=>el.currentTime)).toBeGreaterThan(0);
 const download=page.waitForEvent('download');await page.getByRole('link',{name:'Download audio'}).click();
 expect((await download).suggestedFilename()).toBe('reply-1.wav');
 await page.getByText('Read reply',{exact:true}).click();await expect(page.getByText('Hello from the assistant.',{exact:true})).toBeVisible();
 await page.getByLabel('Message',{exact:true}).fill('Tell me more');await page.getByLabel('Message',{exact:true}).press('Enter');
 await expect(page.getByLabel('Audio reply')).toHaveCount(2);
 expect(requests[1].history).toEqual([{participant:'Hello',response:'Hello from the assistant.'}]);
 fail=true;await page.getByLabel('Message',{exact:true}).fill('Try again');await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Groq error (HTTP 429): rate_limit_exceeded; Daily token limit reached.');
 expect(consoleErrors).toContain('[API] POST /chat/audio (HTTP 502): Groq error (HTTP 429): rate_limit_exceeded; Daily token limit reached.');
 await expect(page.getByLabel('Message',{exact:true})).toHaveValue('Try again');
 await expect(page.getByLabel('Audio reply')).toHaveCount(2);
 await page.setViewportSize({width:390,height:844});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await page.screenshot({path:'test-results/chat-mobile.png',fullPage:true});
});

test('autoplay can be disabled, remembered, and enabled for new replies',async({page})=>{
 await page.addInitScript(()=>{(window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};});
 let replies=0;
 await page.route('**/api/v1/chat/audio',route=>route.fulfill({json:{response:'Hello.',audio_id:`autoplay-${++replies}.wav`}}));
 await page.route('**/api/v1/audio/files/autoplay-*.wav',route=>route.fulfill({contentType:'audio/wav',body:wav}));
 await page.goto('/');await page.getByLabel('Administrator token').fill('browser-test-admin');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByText('Settings',{exact:true}).click();
 const autoplay=page.getByRole('checkbox',{name:'Autoplay audio replies'});
 await expect(autoplay).toBeChecked();await autoplay.uncheck();
 await page.reload();await page.getByText('Settings',{exact:true}).click();await expect(autoplay).not.toBeChecked();
 await page.getByLabel('Message',{exact:true}).fill('Manual playback');await page.getByRole('button',{name:'Send',exact:true}).click();
 const players=page.getByLabel('Audio reply');
 await expect.poll(()=>players.first().evaluate((el:HTMLAudioElement)=>el.readyState)).toBeGreaterThanOrEqual(2);
 expect(await players.first().evaluate((el:HTMLAudioElement)=>({paused:el.paused,time:el.currentTime}))).toEqual({paused:true,time:0});
 await autoplay.check();
 await page.getByLabel('Message',{exact:true}).fill('Automatic playback');await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(players).toHaveCount(2);
 await expect.poll(()=>players.last().evaluate((el:HTMLAudioElement)=>el.currentTime)).toBeGreaterThan(0);
 expect(await players.first().evaluate((el:HTMLAudioElement)=>el.currentTime)).toBe(0);
 await expect(page.getByLabel('Chat mode',{exact:true})).toBeEnabled();
 await page.getByLabel('Chat mode',{exact:true}).selectOption('group_selection');
 await page.getByLabel('Chat mode',{exact:true}).selectOption('free_talk');
 await expect.poll(()=>players.last().evaluate((el:HTMLAudioElement)=>el.readyState)).toBeGreaterThanOrEqual(2);
 expect(await players.last().evaluate((el:HTMLAudioElement)=>el.paused)).toBe(true);
});

test('blocked autoplay leaves a playable reply and a helpful message',async({page})=>{
 await page.addInitScript(()=>{
   (window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};
   const play=HTMLMediaElement.prototype.play;
   HTMLMediaElement.prototype.play=function(){
     if(this.getAttribute('aria-label')!=='Audio reply')return play.call(this);
     HTMLMediaElement.prototype.play=play;
     return Promise.reject(new DOMException('User gesture required','NotAllowedError'));
   };
 });
 await page.route('**/api/v1/chat/audio',route=>route.fulfill({json:{response:'Hello.',audio_id:'blocked.wav'}}));
 await page.route('**/api/v1/audio/files/blocked.wav',route=>route.fulfill({contentType:'audio/wav',body:wav}));
 await page.goto('/');await page.getByLabel('Administrator token').fill('browser-test-admin');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByLabel('Message',{exact:true}).fill('Hello');await page.getByRole('button',{name:'Send',exact:true}).click();
 const notice=page.getByText('Autoplay was blocked. Press Play to listen.');
 await expect(notice).toBeVisible();await expect(page.getByRole('alert')).toHaveCount(0);
 await page.getByLabel('Audio reply').evaluate((el:HTMLAudioElement)=>el.play());
 await expect(notice).toHaveCount(0);
 await expect.poll(()=>page.getByLabel('Audio reply').evaluate((el:HTMLAudioElement)=>el.currentTime)).toBeGreaterThan(0);
});

test('legacy routes redirect to chat, with session restore and sign out',async({page})=>{
 await page.addInitScript(()=>{(window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};});
 const eventRequests:string[]=[];
 page.on('request',request=>{if(request.url().includes('/api/v1/hat/'))eventRequests.push(request.url());});
 page.on('websocket',socket=>{if(new URL(socket.url()).pathname.startsWith('/ws/'))eventRequests.push(socket.url());});
 await page.goto('/');
 await page.getByLabel('Administrator token').fill('invalid-token');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page.getByRole('alert')).toBeVisible();
 await expect(page.getByLabel('Message',{exact:true})).toHaveCount(0);
 await page.getByLabel('Administrator token').fill('browser-test-admin');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page.getByLabel('Message',{exact:true})).toBeVisible();
 for(const path of ['dashboard','hat-control','virtual-hat','group-selection','treasure-hunt','participants','challenges','conversations','audio-library','activity-logs','settings']){
   await page.goto('/'+path);await expect(page).toHaveURL(/\/chat$/);
   await expect(page.getByLabel('Message',{exact:true})).toBeVisible();
   await expect(page.locator('nav,aside')).toHaveCount(0);
 }
 expect(eventRequests).toEqual([]);
 await page.getByRole('button',{name:'Sign out',exact:true}).click();
 await expect(page.getByLabel('Administrator token')).toBeVisible();
 await page.reload();await expect(page.getByLabel('Administrator token')).toBeVisible();
 await expect(page.getByLabel('Message',{exact:true})).toHaveCount(0);
});

test('group audio appends the supplied ceremony clip after the announcement',async({page})=>{
 await page.addInitScript(()=>{(window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};});
 let clarify=false;
 let releaseReply=()=>{};
 const nextReply=new Promise<void>(resolve=>{releaseReply=resolve;});
 await page.route('**/api/v1/chat/participants',route=>route.fulfill({json:[]}));
 await page.route('**/api/v1/chat/audio',async route=>{
   if(clarify)await nextReply;
   await route.fulfill({json:clarify
   ?{response:'What is your name?',audio_id:'clarification.wav',needs_clarification:true}
   :{response:'Your house is..... Ravenclaw!',audio_id:'ceremony.wav',participant:{id:'luna',name:'Luna',house:'ravenclaw'}}});
 });
 await page.route('**/api/v1/audio/files/*.wav',route=>route.fulfill({contentType:'audio/wav',body:wav}));
 await page.goto('/');await page.getByLabel('Administrator token').fill('browser-test-admin');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByText('Settings',{exact:true}).click();await page.getByLabel('Chat mode',{exact:true}).selectOption('group_selection');
 await page.getByLabel('Message',{exact:true}).fill('Luna');await page.getByRole('button',{name:'Send',exact:true}).click();
 const players=page.getByLabel('Audio reply');
 await expect(players).toHaveCount(1);
 await expect.poll(()=>players.first().evaluate((el:HTMLAudioElement)=>el.duration)).toBe(11);
 const sequence=await players.first().evaluate(async(el:HTMLAudioElement)=>{
   const decoder=new OfflineAudioContext(2,1,44100);
   const [joined,clip]=await Promise.all([
     fetch(el.src).then(r=>r.arrayBuffer()).then(b=>decoder.decodeAudioData(b)),
     fetch(new URL('audio/sorting-ceremony.wav',document.baseURI)).then(r=>r.arrayBuffer()).then(b=>decoder.decodeAudioData(b)),
   ]);
   const samples=joined.getChannelData(0),original=clip.getChannelData(0);
   let prefixPeak=0,maxDifference=0;
   for(let i=0;i<44100;i++)prefixPeak=Math.max(prefixPeak,Math.abs(samples[i]));
   for(let i=0;i<original.length;i++)maxDifference=Math.max(maxDifference,Math.abs(samples[44100+i]-original[i]));
   return {prefixPeak,maxDifference,duration:joined.duration,expectedDuration:1+clip.duration};
 });
 expect(sequence.prefixPeak).toBe(0);
 expect(sequence.maxDifference).toBeLessThan(.0001);
 expect(sequence.duration).toBeCloseTo(sequence.expectedDuration,3);
 await expect(page.getByRole('link',{name:'Download audio'})).toHaveAttribute('download','ceremony-ceremony.wav');
 await expect(page.getByRole('alert')).toHaveCount(0);
 await players.first().evaluate(async(el:HTMLAudioElement)=>{el.currentTime=2;await el.play();});
 await expect.poll(()=>players.first().evaluate((el:HTMLAudioElement)=>el.paused)).toBe(false);
 clarify=true;await page.getByLabel('Message',{exact:true}).fill('Hello');await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect.poll(()=>players.first().evaluate((el:HTMLAudioElement)=>el.paused)).toBe(true);
 expect(await players.first().evaluate((el:HTMLAudioElement)=>el.currentTime)).toBe(0);
 await expect(players).toHaveCount(1);
 releaseReply();
 await expect(players).toHaveCount(2);
 await expect.poll(()=>players.last().evaluate((el:HTMLAudioElement)=>el.duration)).toBe(1);
 await expect(page.getByRole('link',{name:'Download audio'}).last()).toHaveAttribute('download','clarification.wav');
});

test('chat settings switch modes and keep their conversations separate',async({page})=>{
 await page.addInitScript(()=>{(window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};});
 const requests:any[]=[];
 await page.route('**/api/v1/chat/audio',async route=>{
   const body=route.request().postDataJSON();requests.push(body);
   await route.fulfill({json:{response:`Reply in ${body.mode}`,audio_id:`mode-${requests.length}.wav`}});
 });
 await page.route('**/api/v1/audio/files/mode-*.wav',route=>route.fulfill({contentType:'audio/wav',body:wav}));
 await page.goto('/');await page.getByLabel('Administrator token').fill('browser-test-admin');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByText('Settings',{exact:true}).click();
 const mode=page.getByLabel('Chat mode',{exact:true});
 await expect(mode.locator('option')).toHaveText(['Group selection','Free talk','Treasure hunt']);
 await expect(mode).toHaveValue('free_talk');
 const message=page.getByLabel('Message',{exact:true});
 await message.fill('Free chat question');await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByLabel('Audio reply')).toHaveCount(1);
 await expect(page.getByRole('button',{name:'Send',exact:true})).toBeDisabled();
 await mode.selectOption('group_selection');await expect(page.getByLabel('Audio reply')).toHaveCount(0);
 await message.fill('My name is Luna');await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByLabel('Audio reply')).toHaveCount(1);
 await expect(mode).toBeEnabled();
 expect(requests[1]).toMatchObject({mode:'group_selection',history:[]});
 await mode.selectOption('free_talk');await expect(page.getByText('Free chat question',{exact:true})).toBeVisible();
 await expect(page.getByText('My name is Luna',{exact:true})).toHaveCount(0);
 await message.fill('Continue our chat');await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByLabel('Audio reply')).toHaveCount(2);await expect(mode).toBeEnabled();
 expect(requests[2]).toMatchObject({mode:'free_talk',history:[{participant:'Free chat question',response:'Reply in free_talk'}]});
 await mode.selectOption('group_selection');await page.reload();
 await page.getByText('Settings',{exact:true}).click();await expect(mode).toHaveValue('group_selection');
});

test('group selection clarifies names, retries safely, lists distinct IDs and edits people',async({page})=>{
 await page.addInitScript(()=>{
   (window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};
   Object.defineProperty(crypto,'randomUUID',{value:undefined});
 });
 const people:any[]=[];const requests:any[]=[];let failSpeech=true;
 await page.route('**/api/v1/chat/participants',route=>route.fulfill({json:people}));
 await page.route('**/api/v1/chat/participants/*',async route=>{
   if(route.request().method()==='DELETE'){
     const index=people.findIndex(p=>route.request().url().endsWith(p.id));
     people.splice(index,1);await route.fulfill({json:{ok:true}});return;
   }
   const person=people.find(p=>route.request().url().endsWith(p.id));
   Object.assign(person,route.request().postDataJSON());await route.fulfill({json:person});
 });
 await page.route('**/api/v1/chat/audio',async route=>{
   const body=route.request().postDataJSON();requests.push(body);
   if(body.text==='unclear'){
     await route.fulfill({json:{response:'Hmmmm... tell me your name once more, young wizard.',audio_id:'sort-clarify.wav',participant:null,needs_clarification:true}});return;
   }
   let person=people.find(p=>p.request_id===body.request_id);
   if(!person){person={id:`00000000-0000-4000-8000-00000000000${people.length+1}`,name:body.text,house:people.length?'hufflepuff':'gryffindor',request_id:body.request_id};people.push(person);}
   if(failSpeech){failSpeech=false;await route.fulfill({status:502,json:{error:{message:'Speech failed. Please retry.'}}});return;}
   await route.fulfill({json:{response:`Welcome ${person.name} to ${person.house}`,audio_id:`sort-${person.id}.wav`,participant:person}});
 });
 await page.route('**/api/v1/audio/files/sort-*.wav',route=>route.fulfill({contentType:'audio/wav',body:wav}));
 await page.goto('/');await page.getByLabel('Administrator token').fill('browser-test-admin');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByText('Settings',{exact:true}).click();await page.getByLabel('Chat mode',{exact:true}).selectOption('group_selection');
 await expect(page.getByRole('table')).toContainText('No people assigned yet.');
 const message=page.getByLabel('Message',{exact:true});const send=page.getByRole('button',{name:'Send',exact:true});
 await message.fill('unclear');await send.click();await expect(page.getByLabel('Audio reply')).toHaveCount(1);
 await expect(page.getByRole('table')).toContainText('No people assigned yet.');
 await message.fill('Bhuvanesh');await send.click();await expect(page.getByRole('alert')).toContainText('Speech failed');
 await expect(page.getByRole('table')).toContainText('Bhuvanesh');await expect(message).toHaveValue('Bhuvanesh');
 await send.click();await expect(page.getByLabel('Audio reply')).toHaveCount(2);
 expect(requests[1].request_id).toBe(requests[2].request_id);
 expect(requests[1].request_id).toMatch(/^[0-9a-f-]{36}$/);
 await message.fill('Bhuvanesh');await send.click();
 await expect(page.getByRole('row').filter({hasText:'Bhuvanesh'})).toHaveCount(2);
 expect(requests[3].request_id).not.toBe(requests[2].request_id);expect(requests[3].history).toEqual([]);
 const second=page.getByRole('row').filter({hasText:people[1].id});
 await second.getByRole('button',{name:'Edit person '+people[1].id,exact:true}).click();
 await page.getByLabel('Person name',{exact:true}).fill('Bhuvanesh Kumar');
 await expect(page.getByLabel('Person group').getByRole('option',{name:'Gryffindor',exact:true})).toBeDisabled();
 await page.getByLabel('Person group').selectOption('slytherin');await second.getByRole('button',{name:'Save',exact:true}).click();
 await expect(second).toContainText('Bhuvanesh Kumar');await expect(second).toContainText('Slytherin');
 expect(people[0].name).toBe('Bhuvanesh');expect(people[1].id).not.toBe(people[0].id);
 await page.reload();await expect(page.getByRole('table')).toContainText('Bhuvanesh Kumar');
 const removedId=people[1].id;
 const deleteButton=page.getByRole('button',{name:'Delete person '+removedId,exact:true});
 page.once('dialog',dialog=>dialog.dismiss());await deleteButton.click();
 await expect(page.getByRole('table')).toContainText(removedId);
 page.once('dialog',dialog=>dialog.accept());await deleteButton.click();
 await expect(page.getByRole('table')).not.toContainText(removedId);
 await expect(page.getByRole('table')).toContainText(people[0].id);
 await page.reload();await expect(page.getByRole('table')).not.toContainText(removedId);
 await expect(page.getByRole('table')).toContainText('Bhuvanesh');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});

test('ElevenLabs switch shows text replies, persists and can enable voice again',async({page})=>{
 await page.addInitScript(()=>{(window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};});
 const requests:any[]=[];const audioRequests:string[]=[];
 await page.route('**/api/v1/chat/audio',async route=>{
   const body=route.request().postDataJSON();requests.push(body);
   await route.fulfill({json:{response:`Reply ${requests.length}`,audio_id:body.audio_enabled?'voice.wav':null}});
 });
 await page.route('**/api/v1/audio/files/*',route=>{
   audioRequests.push(route.request().url());return route.fulfill({contentType:'audio/wav',body:wav});
 });
 await page.goto('/');await page.getByLabel('Administrator token').fill('browser-test-admin');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByText('Settings',{exact:true}).click();
 const voice=page.getByLabel('ElevenLabs voice',{exact:true});
 await expect(voice).toBeChecked();await voice.uncheck();
 await expect(page.getByLabel('Autoplay audio replies')).toBeDisabled();
 for(let turn=1;turn<=2;turn++){
   await page.getByLabel('Message',{exact:true}).fill(`Hello ${turn}`);
   await page.getByRole('button',{name:'Send',exact:true}).click();
   await expect(page.getByText(`Reply ${turn}`,{exact:true})).toBeVisible();
 }
 expect(requests.every(body=>body.audio_enabled===false)).toBe(true);
 expect(requests[1].history).toEqual([{participant:'Hello 1',response:'Reply 1'}]);
 await expect(page.getByLabel('Audio reply')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Load audio',exact:true})).toHaveCount(0);
 expect(audioRequests).toEqual([]);
 await page.reload();await page.getByText('Settings',{exact:true}).click();
 await expect(voice).not.toBeChecked();await voice.check();
 await page.getByLabel('Message',{exact:true}).fill('Speak again');
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByLabel('Audio reply')).toHaveCount(1);
 expect(requests[2].audio_enabled).toBe(true);expect(audioRequests).toHaveLength(1);
});

test('a removed saved chat mode falls back to free talk',async({page})=>{
 await page.addInitScript(()=>{
   (window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};
   sessionStorage.setItem('chat-mode','retired_mode');
   sessionStorage.setItem('chat-audio-enabled','false');
 });
 const requests:any[]=[];
 await page.route('**/api/v1/chat/audio',async route=>{
   requests.push(route.request().postDataJSON());
   await route.fulfill({json:{response:'Welcome back.',audio_id:null}});
 });
 await page.goto('/');await page.getByLabel('Administrator token').fill('browser-test-admin');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByText('Settings',{exact:true}).click();
 const mode=page.getByLabel('Chat mode',{exact:true});
 await expect(mode).toHaveValue('free_talk');
 await expect(mode.locator('option')).toHaveText(['Group selection','Free talk','Treasure hunt']);
 await expect(page.getByText('Organizer setup · includes answers and spells')).toHaveCount(0);
 await page.getByLabel('Message',{exact:true}).fill('Hello');
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByText('Welcome back.',{exact:true})).toBeVisible();
 expect(requests).toHaveLength(1);
 expect(requests[0]).toMatchObject({mode:'free_talk',history:[],audio_enabled:false});
 expect(requests[0]).not.toHaveProperty('treasure');
});
