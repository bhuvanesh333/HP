import { test, expect } from '@playwright/test';

test('organizer edits one house and restarts all four through the progress API', async ({page})=>{
  await page.addInitScript(()=>{
    (window as any).__HAT_CONFIG__={apiUrl:'http://127.0.0.1:8017/api/v1'};
    sessionStorage.setItem('chat-mode','treasure_hunt');
    sessionStorage.setItem('chat-music','false');
  });
  await page.goto('/');
  await page.getByLabel('Administrator token').fill('browser-test-admin');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  const table=page.getByRole('region',{name:'Treasure hunt progress'});
  const row=table.getByRole('row').filter({hasText:'Gryffindor'});
  const edit=row.getByRole('button',{name:'Edit Challenge 1 for Gryffindor'});
  const restart=table.getByRole('button',{name:'Restart Challenge 1 for all'});
  await edit.click();
  await expect(row.getByRole('option')).toHaveText(['In progress','Completed']);
  await row.getByRole('combobox').selectOption('completed');
  await row.getByRole('button',{name:'Save'}).click();
  await expect(row.getByRole('cell',{name:'Completed',exact:true})).toBeVisible();
  await page.reload();
  await expect(row.getByRole('cell',{name:'Unlocked',exact:true})).toBeVisible();
  await edit.click();
  await row.getByRole('combobox').selectOption('in_progress');
  await row.getByRole('button',{name:'Cancel'}).click();
  await expect(row.getByRole('cell',{name:'Completed',exact:true})).toBeVisible();
  page.once('dialog',dialog=>dialog.dismiss());
  await restart.click();
  await expect(row.getByRole('cell',{name:'Completed',exact:true})).toBeVisible();
  page.once('dialog',dialog=>dialog.accept());
  await restart.click();
  await expect(table.getByRole('cell',{name:'Not started',exact:true})).toHaveCount(4);
  await page.reload();
  await expect(table.getByRole('cell',{name:'Locked',exact:true})).toHaveCount(4);
});

test('treasure hunt confirms each team, submits its spell and retains progress', async ({page}) => {
  await page.addInitScript(() => {
    (window as any).__HAT_CONFIG__ = {apiUrl:'http://127.0.0.1:8017/api/v1'};
    sessionStorage.setItem('chat-audio-enabled','false');
    sessionStorage.setItem('chat-music','false');
  });
  const teams=['gryffindor','hufflepuff','ravenclaw','slytherin'].map(house=>({
    house,active_challenge_id:null as string|null,
    challenge_1:{status:'locked',completed_at:null as string|null,spell_attempt_count:0},
    challenge_2:{status:'locked',completed_at:null as string|null},
  }));
  const confirmed = new Set<string>();
  const requests:any[]=[];
  await page.route('**/api/v1/chat/treasure-hunt/progress',route=>route.fulfill({json:teams}));
  await page.route('**/api/v1/chat/audio',async route=>{
    const body=route.request().postDataJSON(); requests.push(body);
    let response='Neenga entha house?';
    let state:typeof teams[number]|null=null;
    if(body.text==='Gryffindor'){
      confirmed.add(body.session_id);
      teams[0].challenge_1.status='in_progress';teams[0].active_challenge_id='challenge_1';
      state=teams[0];response='Gryffindor team, oru mukkiyamaana vaarthaiya gavaninga.';
    }else if(confirmed.has(body.session_id)&&body.text==='Lumos Maxima'){
      teams[0].challenge_1={status:'completed',completed_at:'2026-12-15T12:00:00Z',spell_attempt_count:1};
      teams[0].challenge_2.status='unlocked';teams[0].active_challenge_id='challenge_2';
      state=teams[0];response='Gryffindor, unga first challenge complete!';
    }
    await route.fulfill({json:{response,audio_id:null,treasure_hunt:state}});
  });
  await page.goto('/');
  await page.getByLabel('Administrator token').fill('browser-test-admin');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByText('Settings',{exact:true}).click();
  await page.getByLabel('Chat mode',{exact:true}).selectOption('treasure_hunt');
  await page.getByText('Settings',{exact:true}).click();
  await expect(page.getByRole('region',{name:'Treasure hunt progress'})).toBeVisible();
  const send=async(text:string)=>{
    await page.getByLabel('Message',{exact:true}).fill(text);
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await expect(page.getByRole('button',{name:'New team',exact:true})).toBeEnabled();
    await expect(page.getByLabel('Message',{exact:true})).toHaveValue('');
  };
  await send('Paper 1 hint please');
  await expect(page.getByText('Neenga entha house?',{exact:true})).toBeVisible();
  await send('Gryffindor');
  await expect(page.getByText('Gryffindor team, oru mukkiyamaana vaarthaiya gavaninga.',{exact:true})).toBeVisible();
  await send('Lumos Maxima');
  const gryffindor=page.getByRole('row').filter({has:page.getByRole('cell',{name:'Gryffindor',exact:true})});
  await expect(gryffindor.getByRole('cell',{name:'Completed',exact:true})).toBeVisible();
  await expect(gryffindor.getByRole('cell',{name:'Unlocked',exact:true})).toBeVisible();
  expect(requests.every(request=>request.mode==='treasure_hunt'&&request.audio_enabled===false)).toBe(true);
  expect(requests[1].session_id).toBe(requests[0].session_id);
  expect(requests[2].session_id).toBe(requests[0].session_id);
  expect(requests[2].history).toEqual([]);
  await page.getByRole('button',{name:'New team',exact:true}).click();
  await expect(page.getByText('Gryffindor, unga first challenge complete!',{exact:true})).toHaveCount(0);
  await send('Paper 1 hint please');
  await expect(page.getByText('Neenga entha house?',{exact:true})).toBeVisible();
  expect(requests[3].session_id).not.toBe(requests[0].session_id);
  expect(requests[3].history).toEqual([]);
  await expect(gryffindor.getByRole('cell',{name:'Completed',exact:true})).toBeVisible();
  await page.reload();
  await expect(gryffindor.getByRole('cell',{name:'Completed',exact:true})).toBeVisible();
});
