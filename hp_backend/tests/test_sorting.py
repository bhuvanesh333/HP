import json
import re
from html import unescape
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4
import httpx
from httpx import AsyncClient
import pytest
from fastapi.testclient import TestClient
from app.main import create_app
from app.core.config import Settings
from app.core.exceptions import DomainError
from app.infrastructure.participants import Participants

def spoken_text(request):
    return unescape(re.sub(r'<break time="[0-9.]+s" />|\[[^\]]+\]','',json.loads(request.content)['text']))

@pytest.fixture
def sorting(tmp_path,monkeypatch):
    settings=Settings(audio_dir=tmp_path/'audio',participants_db=tmp_path/'people.db',origins='http://localhost:4200',admin_token='test-token',groq_key='test',eleven_key='test',eleven_voice='test',eleven_model='eleven_multilingual_v2')
    app=create_app(settings)
    calls=[]
    def handle(request):
        calls.append(request)
        if request.url.host=='api.groq.com':
            body=json.loads(request.content)
            text=body['messages'][-1]['content']
            if 'response_format' not in body:
                from app.prompts.hat_personality import NAME_CHAT_REPLY
                if NAME_CHAT_REPLY in body['messages'][0]['content']:
                    content=f'Ah, I hear your "{text}"! What is your name, young wizard?'
                    return httpx.Response(200,json={'choices':[{'message':{'content':content}}]})
                details=json.loads(text)
                content=f"Ahhh... {details['name']}! Your thoughts are tickling my stitches! I imagine you could charm a grumpy staircase. Your house is..... {details['assigned_house']}!"
                return httpx.Response(200,json={'choices':[{'message':{'content':content}}]})
            assert body['response_format']=={'type':'json_object'}
            decision={'name':text,'clarification':''} if text not in ('unclear','invalid') else {'name':None,'clarification':'Hmmmm... tell me your name once more, young wizard.'}
            if text=='invalid':decision={'name':'4821','clarification':''}
            return httpx.Response(200,json={'choices':[{'message':{'content':json.dumps(decision)}}]})
        return httpx.Response(200,content=b'test-mp3',headers={'content-type':'audio/mpeg'})
    original=httpx.AsyncClient
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:original(transport=httpx.MockTransport(handle),**kwargs))
    with TestClient(app) as client:
        client.headers['Authorization']='Bearer test-token'
        yield client,app,calls

def send(client,name,request_id=None):
    return client.post('/api/v1/chat/audio',json={'text':name,'mode':'group_selection','request_id':str(request_id or uuid4())})

def test_unique_groups_names_and_ids_survive_restart(sorting):
    client,app,calls=sorting
    people=[]
    # Equal names represent different people; Indian scripts and initials are preserved.
    for name in ['Sai Ram','Sai Ram','அருண்','A. P. Kumar']:
        response=send(client,name)
        assert response.status_code==200
        person=response.json()['participant']
        assert person['name']==name
        UUID(person['id'])
        assert person['house'].title() in response.json()['response']
        people.append(person)
    assert len({person['id'] for person in people})==4
    assert len({person['house'] for person in people})==4
    full=send(client,'Ananya').json()
    assert full['participant'] is None
    assert 'all four houses' in full['response']
    assert len(client.get('/api/v1/chat/participants').json())==4
    assert len(Participants(app.state.ai.participants.path).list())==4

@pytest.mark.parametrize('text',['unclear','invalid'])
def test_unclear_name_asks_in_character_without_assigning(sorting,text):
    client,app,calls=sorting
    response=send(client,text).json()
    assert response['needs_clarification'] is True
    assert response['participant'] is None
    assert client.get('/api/v1/chat/participants').json()==[]
    assert 'name' in response['response']
    assert spoken_text(calls[-1])==response['response']

def test_retry_after_speech_failure_reuses_assignment_and_audio(sorting,monkeypatch):
    client,app,calls=sorting
    ident=uuid4()
    original=app.state.ai.speech_file
    async def failed(text,**kwargs):raise DomainError('Speech failed',502)
    monkeypatch.setattr(app.state.ai,'speech_file',failed)
    assert send(client,'Bhuvanesh',ident).status_code==502
    first=client.get('/api/v1/chat/participants').json()[0]
    monkeypatch.setattr(app.state.ai,'speech_file',original)
    response=send(client,'Bhuvanesh',ident).json()
    assert response['participant']['id']==first['id']
    assert response['participant']['house']==first['house']
    count=len(calls)
    assert send(client,'Bhuvanesh',ident).json()['audio_id']==response['audio_id']
    assert len(calls)==count
    assert len(client.get('/api/v1/chat/participants').json())==1

def test_llm_announcement_uses_name_meaning_prompt_and_goes_to_speech(sorting):
    client,app,calls=sorting
    reply=send(client,'Ananya').json()
    announcement_request=json.loads(calls[1].content)
    from app.prompts.hat_personality import SORTING_ANNOUNCEMENT
    assert SORTING_ANNOUNCEMENT in announcement_request['messages'][0]['content']
    details=json.loads(announcement_request['messages'][-1]['content'])
    assert details['name']=='Ananya'
    assert details['assigned_house']==reply['participant']['house'].title()
    assert announcement_request['temperature']==.85
    assert set(details)=={'name','assigned_house','previous_announcements'}
    assert reply['response'].startswith('Ahhh... Ananya!')
    assert 'I imagine you could charm a grumpy staircase.' in reply['response']
    assert reply['response'].endswith('Your house is..... '+details['assigned_house']+'!')
    assert spoken_text(calls[2])==reply['response']
    stored=app.state.ai.participants.list()[0]
    assert stored['response']==reply['response']

def test_bad_generated_house_uses_fallback_and_retry_reuses_audio(sorting,monkeypatch):
    client,app,calls=sorting
    original=app.state.ai.generate_announcement
    async def wrong(person):
        # Exercise the real validator by replacing only the announcement completion.
        original_completion=app.state.ai.completion
        wrong_house=next(house for house in ('gryffindor','hufflepuff','ravenclaw','slytherin') if house!=person['house'])
        async def completion(system,text,**kwargs):return f"{person['name']}, welcome to {wrong_house.title()}!"
        monkeypatch.setattr(app.state.ai,'completion',completion)
        try:return await original(person)
        finally:monkeypatch.setattr(app.state.ai,'completion',original_completion)
    monkeypatch.setattr(app.state.ai,'generate_announcement',wrong)
    ident=uuid4()
    result=send(client,'Ananya',ident)
    assert result.status_code==200
    reserved=app.state.ai.participants.list()[0]
    assert reserved['response'].endswith('Your house is..... '+reserved['house'].title()+'!')
    assert len(calls)==2  # Name extraction and fallback speech; invalid announcement is never spoken.
    assert spoken_text(calls[-1])==reserved['response']
    monkeypatch.setattr(app.state.ai,'generate_announcement',original)
    reply=send(client,'Ananya',ident).json()
    assert reply['participant']['id']==reserved['id']
    assert reply['participant']['house']==reserved['house']
    assert reply['response']==reserved['response']
    assert reply['audio_id']==reserved['audio_id']
    assert len(calls)==2
    assert len(app.state.ai.participants.list())==1

def test_editing_name_invalidates_old_announcement_and_generates_new_text(sorting):
    client,app,calls=sorting
    ident=uuid4()
    first=send(client,'Ananya',ident).json()
    person=first['participant']
    client.patch('/api/v1/chat/participants/'+person['id'],json={'name':'Ananya S.','house':person['house']})
    reply=send(client,'Ananya',ident).json()
    assert reply['participant']['id']==person['id']
    assert reply['participant']['name']=='Ananya S.'
    assert reply['response']!=first['response']
    assert 'Ananya S.' in reply['response']
    assert reply['audio_id']!=first['audio_id']
    assert spoken_text(calls[-1])==reply['response']

@pytest.mark.parametrize('announcement',[
    'Ananya, welcome to Gryffindor!',
    'Ananya, your house is..... Gryffindor! Have fun!',
    'Ananya, Gryffindor awaits. Your house is..... Gryffindor!',
])
def test_house_is_revealed_only_at_the_end(sorting,monkeypatch,announcement):
    import asyncio
    client,app,calls=sorting
    async def completion(*args,**kwargs):return announcement
    monkeypatch.setattr(app.state.ai,'completion',completion)
    with pytest.raises(DomainError):
        asyncio.run(app.state.ai.generate_announcement({'id':'example','name':'Ananya','house':'gryffindor'}))

def test_table_updates_by_id_and_rejects_occupied_groups(sorting):
    client,app,calls=sorting
    one=send(client,'Ananya').json()['participant']
    two=send(client,'Ananya').json()['participant']
    path='/api/v1/chat/participants/'+one['id']
    update={'name':'Ananya S.','house':one['house']}
    assert client.patch(path,json=update,headers={'Authorization':''}).status_code==401
    saved=client.patch(path,json=update).json()
    assert saved['name']=='Ananya S.' and saved['id']==one['id']
    assert client.patch(path,json={**update,'house':two['house']}).status_code==409
    available=next(house for house in ['gryffindor','hufflepuff','ravenclaw','slytherin'] if house not in (one['house'],two['house']))
    assert client.patch(path,json={**update,'house':available}).json()['house']==available
    people=client.get('/api/v1/chat/participants').json()
    assert next(person for person in people if person['id']==two['id'])['name']=='Ananya'
    assert client.patch(path,json={**update,'name':'123'}).status_code==422
    assert client.patch('/api/v1/chat/participants/'+str(uuid4()),json=update).status_code==404

def test_concurrent_assignments_never_repeat_groups(tmp_path):
    repo=Participants(tmp_path/'people.db')
    def assign(index):return repo.assign('Sai Ram',uuid4())
    with ThreadPoolExecutor(max_workers=8) as pool:results=list(pool.map(assign,range(8)))
    assigned=[person for person in results if person]
    assert len(assigned)==4
    assert len({person['house'] for person in assigned})==4
    assert len(repo.list())==4
    ident=uuid4()
    empty=Participants(tmp_path/'same-request.db')
    with ThreadPoolExecutor(max_workers=4) as pool:
        results=list(pool.map(lambda _:empty.assign('Bhuvanesh',ident),range(4)))
    assert len({person['id'] for person in results})==1

def test_delete_by_id_preserves_same_name_person_and_frees_group(sorting):
    client,app,calls=sorting
    people=[send(client,name).json()['participant'] for name in ['Sai Ram','Sai Ram','Ananya','Kumar']]
    target=people[0]
    path='/api/v1/chat/participants/'+target['id']
    assert client.delete(path,headers={'Authorization':''}).status_code==401
    assert len(app.state.ai.participants.list())==4
    assert client.delete(path).json()=={'ok':True}
    remaining=client.get('/api/v1/chat/participants').json()
    assert len(remaining)==3
    assert target['id'] not in {row['id'] for row in remaining}
    assert people[1]['id'] in {row['id'] for row in remaining}
    replacement=send(client,'Arun').json()['participant']
    assert replacement['house']==target['house']
    assert replacement['id']!=target['id']
    assert client.delete(path).status_code==404
    assert client.delete('/api/v1/chat/participants/not-a-uuid').status_code==422
    response=client.options(path,headers={'Origin':'http://localhost:4200','Access-Control-Request-Method':'DELETE','Access-Control-Request-Headers':'authorization'})
    assert response.status_code==200
    assert 'DELETE' in response.headers['access-control-allow-methods']


def test_fallback_catalogue_has_twenty_valid_dialogues_per_house():
    import re
    from app.prompts.sorting_fallbacks import FALLBACK_DIALOGUES
    from app.infrastructure.participants import HOUSES
    assert set(FALLBACK_DIALOGUES)==set(HOUSES)
    for house,dialogues in FALLBACK_DIALOGUES.items():
        assert len(dialogues)==len(set(dialogues))==20
        for dialogue in dialogues:
            text=dialogue.format(name='அருண்',opening='Ahhh')
            assert 'அருண்' in text
            assert {h for h in HOUSES if re.search(r'\b'+h+r'\b',text,re.I)}=={house}
            assert text.startswith('Ahhh... அருண்!')
            assert len(text.split())<=32
            assert text.endswith('Your house is..... '+house.title()+'!')


@pytest.mark.parametrize('failure',['rate_limit','timeout','malformed','missing_key'])
def test_groq_outage_sorts_four_people_and_speaks_fallbacks(sorting,monkeypatch,failure):
    client,app,calls=sorting
    # Use the actual Groq error handling and keep all external calls mocked.
    def handler(request):
        calls.append(request)
        if request.url.host=='api.groq.com':
            if failure=='timeout':raise httpx.ReadTimeout('timed out',request=request)
            if failure=='malformed':return httpx.Response(200,json={'choices':[]})
            return httpx.Response(429,json={'error':{'code':'rate_limit_exceeded','message':'Limit reached'}})
        return httpx.Response(200,content=b'test-mp3',headers={'content-type':'audio/mpeg'})
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:AsyncClient(transport=httpx.MockTransport(handler),**kwargs))
    if failure=='missing_key':app.state.ai.settings.groq_key=''
    people=[]
    for name in ['Ananya','My name is Sai Ram','அருண்','A. P. Kumar']:
        ident=uuid4()
        result=send(client,name,ident)
        assert result.status_code==200
        reply=result.json()
        person=reply['participant']
        assert person['name'].replace('அருண்','Arun') in reply['response']
        assert reply['response'].endswith('Your house is..... '+person['house'].title()+'!')
        assert spoken_text(calls[-1])==reply['response']
        assert calls[-1].url.host=='api.elevenlabs.io'
        count=len(calls)
        assert send(client,name,ident).json()['audio_id']==reply['audio_id']
        assert len(calls)==count
        people.append(person)
    assert len({person['house'] for person in people})==4
    assert len(app.state.ai.participants.list())==4
    assert send(client,'Another Person').json()['participant'] is None


@pytest.mark.parametrize('text',['1234','Hello','Please choose Gryffindor','Sai and Ram','What is my house?'])
def test_local_name_fallback_clarifies_unclear_input(sorting,monkeypatch,text):
    client,app,calls=sorting
    async def failed(*args,**kwargs):raise DomainError('Groq unavailable',502)
    monkeypatch.setattr(app.state.ai,'completion',failed)
    reply=send(client,text).json()
    assert reply['needs_clarification'] is True
    assert reply['participant'] is None
    assert app.state.ai.participants.list()==[]
    assert calls[-1].url.host=='api.elevenlabs.io'


def test_fallback_speech_retry_preserves_assignment_and_dialogue(sorting,monkeypatch):
    client,app,calls=sorting
    async def failed(*args,**kwargs):raise DomainError('Groq unavailable',502)
    monkeypatch.setattr(app.state.ai,'completion',failed)
    speech=app.state.ai.speech_file
    monkeypatch.setattr(app.state.ai,'speech_file',failed)
    ident=uuid4()
    assert send(client,'Ananya',ident).status_code==502
    person=app.state.ai.participants.list()[0]
    assert person['response']
    assert person['audio_id'] is None
    monkeypatch.setattr(app.state.ai,'speech_file',speech)
    reply=send(client,'Ananya',ident).json()
    assert reply['participant']['id']==person['id']
    assert reply['response']==person['response']
    assert spoken_text(calls[-1])==person['response']


@pytest.mark.parametrize('text',[
    'okok','OKOK!!','ok ok','okay','okayokay','oookkk','yes','no','hmmmm',
    'lol','haha','hi','hello','Thanks!','thank you','asdf','qwerty',
    'My name is okok','1234','!!!',
])
@pytest.mark.parametrize('groq_available',[True,False])
def test_chatter_gets_spoken_name_clarification_without_assigning(sorting,text,groq_available):
    client,app,calls=sorting
    if not groq_available:app.state.ai.settings.groq_key=''
    result=send(client,text)
    assert result.status_code==200
    reply=result.json()
    assert reply['needs_clarification'] is True
    assert reply['participant'] is None
    assert 'name' in reply['response'] or 'call you' in reply['response']
    assert app.state.ai.participants.list()==[]
    assert len(calls)==(2 if groq_available else 1)
    assert calls[-1].url.host=='api.elevenlabs.io'
    assert spoken_text(calls[-1])==reply['response']


def test_proper_name_after_chatter_can_use_same_request_id(sorting):
    client,app,calls=sorting
    ident=uuid4()
    assert send(client,'okok',ident).json()['needs_clarification'] is True
    reply=send(client,'Ananya',ident).json()
    assert reply['participant']['name']=='Ananya'
    assert len(app.state.ai.participants.list())==1


@pytest.mark.parametrize('name',['Hina','Noman','Yasmin','Sai Ram','அருண்','A. P. Kumar'])
def test_chatter_filter_preserves_real_names(name):
    from app.domain.models import NameDecision
    from app.prompts.sorting_fallbacks import fallback_name
    assert NameDecision(name=name).name==name
    assert fallback_name(name).name==name


def test_model_cannot_register_chatter_from_other_input(sorting,monkeypatch):
    client,app,calls=sorting
    async def chatter(*args,**kwargs):return json.dumps({'name':'okok','clarification':''})
    monkeypatch.setattr(app.state.ai,'completion',chatter)
    reply=send(client,'My introduction').json()
    assert reply['needs_clarification'] is True
    assert reply['participant'] is None
    assert app.state.ai.participants.list()==[]


def test_chatter_reply_uses_message_and_conversation_context(sorting):
    from app.prompts.hat_personality import NAME_CHAT_REPLY
    client,app,calls=sorting
    first=send(client,'hello').json()
    history=[{'participant':'hello','response':first['response']}]
    result=client.post('/api/v1/chat/audio',json={'text':'okok','mode':'group_selection','history':history})
    reply=result.json()
    assert reply['response']!=first['response']
    request=json.loads(calls[-2].content)
    assert NAME_CHAT_REPLY in request['messages'][0]['content']
    assert request['messages'][1:]==[
        {'role':'user','content':'hello'},
        {'role':'assistant','content':first['response']},
        {'role':'user','content':'okok'},
    ]
    assert '"okok"' in reply['response']
    assert reply['needs_clarification'] is True
    assert app.state.ai.participants.list()==[]


def test_offline_chatter_replies_match_message_and_avoid_repetition(sorting):
    client,app,calls=sorting
    app.state.ai.settings.groq_key=''
    greeting=send(client,'hello').json()['response']
    thanks=send(client,'thanks').json()['response']
    assert greeting!=thanks
    history=[]
    for _ in range(5):
        reply=client.post('/api/v1/chat/audio',json={'text':'okok','mode':'group_selection','history':history}).json()
        if history:assert reply['response']!=history[-1]['response']
        history.append({'participant':'okok','response':reply['response']})
        assert reply['participant'] is None
    assert app.state.ai.participants.list()==[]


@pytest.mark.parametrize('bad_reply',['Welcome to Gryffindor!','My repeated reply'])
def test_unsafe_or_repeated_chatter_reply_uses_local_response(sorting,monkeypatch,bad_reply):
    client,app,calls=sorting
    async def completion(*args,**kwargs):return bad_reply
    monkeypatch.setattr(app.state.ai,'completion',completion)
    reply=client.post('/api/v1/chat/audio',json={'text':'okok','mode':'group_selection',
        'history':[{'participant':'hello','response':'My repeated reply'}]}).json()
    assert reply['response']!=bad_reply
    assert reply['participant'] is None
    assert reply['needs_clarification'] is True


def test_interactive_sorting_conversation_learns_name_before_assignment(sorting,monkeypatch):
    client,app,calls=sorting
    replies={
        'Who are you?':'I am the ancient Sorting Hat! What is your name, young wizard?',
        'I am nervous':'Take a gentle breath; you are welcome here! What shall I call you?',
        'The weather is lovely':'A splendid day for a magical welcome! May I have your name?',
    }
    observed=[]
    async def completion(system,text,history=None,structured=False,**kwargs):
        observed.append((text,list(history or [])))
        if structured:
            if text=='Hello, my name is Ananya':
                return json.dumps({'name':'Ananya','clarification':''})
            return json.dumps({'name':None,'clarification':replies[text]})
        if text in replies:return replies[text]
        details=json.loads(text)
        return f"{details['name']}, let a splendid new journey begin! Your house is..... {details['assigned_house']}!"
    monkeypatch.setattr(app.state.ai,'completion',completion)
    history=[]
    for text,expected in replies.items():
        reply=client.post('/api/v1/chat/audio',json={'text':text,'mode':'group_selection','history':history}).json()
        assert reply['response']==expected
        assert reply['needs_clarification'] is True
        assert reply['participant'] is None
        assert app.state.ai.participants.list()==[]
        assert observed[-1]==(text,history)
        assert spoken_text(calls[-1])==expected
        history.append({'participant':text,'response':expected})
    result=client.post('/api/v1/chat/audio',json={'text':'Hello, my name is Ananya','mode':'group_selection','history':history})
    assert result.status_code==200
    assert result.json()['participant']['name']=='Ananya'
    assert result.json()['needs_clarification'] is False
    assert len(app.state.ai.participants.list())==1


def test_name_from_history_cannot_be_assigned_to_current_speaker(sorting,monkeypatch):
    client,app,calls=sorting
    async def completion(system,text,history=None,structured=False,**kwargs):
        if structured:return json.dumps({'name':'Ananya','clarification':''})
        return 'Ah, a curious thought! What is your name, young wizard?'
    monkeypatch.setattr(app.state.ai,'completion',completion)
    reply=client.post('/api/v1/chat/audio',json={'text':'A curious thought','mode':'group_selection',
        'history':[{'participant':'Ananya','response':'Welcome!'}]}).json()
    assert reply['participant'] is None
    assert reply['needs_clarification'] is True
    assert app.state.ai.participants.list()==[]


@pytest.mark.parametrize('text,expected',[
    ('Who are you?','hat'),
    ('I am nervous','breath|gently|comfortable|no test'),
    ('I like magic','magic|enchant'),
    ('Please choose Gryffindor','wish|preference|sorting'),
])
def test_interactive_sorting_also_handles_conversation_during_outage(sorting,text,expected):
    import re
    client,app,calls=sorting
    app.state.ai.settings.groq_key=''
    reply=send(client,text).json()
    assert reply['participant'] is None
    assert reply['needs_clarification'] is True
    assert re.search(expected,reply['response'],re.I)
    assert app.state.ai.participants.list()==[]


@pytest.mark.parametrize('groq_available',[True,False])
def test_sorting_audio_emphasises_exact_name_with_pauses_and_slow_delivery(sorting,groq_available):
    client,app,calls=sorting
    if not groq_available:app.state.ai.settings.groq_key=''
    reply=send(client,'A. P. Kumar').json()
    payload=json.loads(calls[-1].content)
    assert '<break time="0.45s" />A. P. Kumar<break time="0.8s" />' in payload['text']
    assert spoken_text(calls[-1])==reply['response']
    assert '<break' not in reply['response']
    assert payload['voice_settings']=={
        'speed':.85,'style':.45,'stability':.65,'similarity_boost':.8,'use_speaker_boost':True,
    }


def test_name_emphasis_keeps_regional_script_and_escapes_markup(sorting):
    client,app,calls=sorting
    text='Ah, அருண்! A tale of <magic> & wonder.'
    assert app.state.ai.sorting_speech_text(text,'அருண்')==(
        'Ah, <break time="0.45s" />அருண்<break time="0.8s" />! A tale of &lt;magic&gt; &amp; wonder.'
    )


def test_models_without_break_support_use_punctuation(sorting):
    client,app,calls=sorting
    app.state.ai.settings.eleven_model='other_model'
    assert app.state.ai.sorting_speech_text('Ah, Ananya! Welcome.','Ananya')=='Ah, ... Ananya ... ! Welcome.'


@pytest.mark.parametrize('model',['eleven_v3','eleven_v4','eleven_v4_turbo'])
def test_expressive_models_use_name_delivery_tags(sorting,model):
    client,app,calls=sorting
    app.state.ai.settings.eleven_model=model
    app.state.ai.settings.groq_key=''
    reply=send(client,'அருண்').json()
    payload=json.loads(calls[-1].content)
    assert payload['text'].startswith('[deep, authoritative, dramatic]')
    assert '[short pause][slow, clear, strongly emphasised]Arun[short pause][dramatic]' in payload['text']
    assert spoken_text(calls[-1])==reply['response']
    assert '[slow' not in reply['response']
    assert '<break' not in payload['text']
    if model.startswith('eleven_v4'):
        assert set(payload['voice_settings'])=={'stability','similarity_boost'}


def test_offline_vocal_opening_then_name_then_joke_strength_and_house(sorting):
    from app.prompts.sorting_performance import HEAD_JOKES, IMAGINED_SKILLS
    client,app,calls=sorting
    app.state.ai.settings.groq_key=''
    jokes=[];skills=[]
    for name in ['Ananya','Sai Ram','அருண்','A. P. Kumar']:
        ident=uuid4()
        reply=send(client,name,ident).json()
        spoken_name=name.replace('அருண்','Arun')
        text=reply['response']
        joke=next(joke for joke in HEAD_JOKES if joke in text)
        skill=next(skill for skill in IMAGINED_SKILLS if skill in text)
        assert re.match(r'^(?:Haaa|Ahhh|Hmmmm)\.\.\. '+re.escape(spoken_name)+r'!',text)
        assert text.index(spoken_name)<text.index(joke)<text.index(skill)<text.index('Your house is.....')
        assert len(text.split())<=32+max(0,len(name.split())-1)
        assert text.endswith('Your house is..... '+reply['participant']['house'].title()+'!')
        assert joke not in jokes
        assert skill not in skills
        assert spoken_text(calls[-1])==text
        jokes.append(joke);skills.append(skill)
        count=len(calls)
        retry=send(client,name,ident).json()
        assert retry['response']==text
        assert retry['audio_id']==reply['audio_id']
        assert len(calls)==count


def test_groq_creates_its_own_joke_and_skill_without_prepared_lines(sorting,monkeypatch):
    client,app,calls=sorting
    completion=app.state.ai.completion
    generated=[]
    async def creative(system,text,history=None,**kwargs):
        if kwargs.get('structured'):return await completion(system,text,history,**kwargs)
        person=json.loads(text)
        assert set(person)=={'name','assigned_house','previous_announcements'}
        response=f"Ahhh... {person['name']}! A brain full of singing teacups! I imagine you could teach a dragon to whisper. Your house is..... {person['assigned_house']}!"
        generated.append(response)
        return response
    monkeypatch.setattr(app.state.ai,'completion',creative)
    reply=send(client,'Ananya').json()
    from app.prompts.sorting_performance import HEAD_JOKES, IMAGINED_SKILLS
    assert reply['response']==generated[0]
    assert not any(reply['response'].startswith(joke) for joke in HEAD_JOKES)
    assert not any(skill in reply['response'] for skill in IMAGINED_SKILLS)
    assert spoken_text(calls[-1])==reply['response']


@pytest.mark.parametrize('problem',['long','wrong_order'])
def test_long_or_misordered_announcement_uses_short_fallback(sorting,monkeypatch,problem):
    client,app,calls=sorting
    original=app.state.ai.completion
    async def completion(system,text,history=None,**kwargs):
        if kwargs.get('structured'):return await original(system,text,history,**kwargs)
        person=json.loads(text)
        if problem=='long':
            return f"Ahhh... {person['name']}! "+'A very long magical tale. '*20+f" Your house is..... {person['assigned_house']}!"
        return f"Your brain escaped! Ahhh... {person['name']}! I imagine you could charm an owl. Your house is..... {person['assigned_house']}!"
    monkeypatch.setattr(app.state.ai,'completion',completion)
    reply=send(client,'Ananya').json()
    assert re.match(r'^(?:Haaa|Ahhh|Hmmmm)\.\.\. Ananya!',reply['response'])
    assert len(reply['response'].split())<=32
    assert spoken_text(calls[-1])==reply['response']
