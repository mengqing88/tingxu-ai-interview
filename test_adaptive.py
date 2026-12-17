import test_support
import json
from playwright.sync_api import sync_playwright

ANSWER='我用 Redis 缓存热点结果，进行了两百次压测，对比延迟与命中率。'
def setup(pl):
    b=pl.chromium.launch()
    p=b.new_page(viewport={'width':390,'height':844})
    p.on('pageerror',lambda e:print(e))
    def reply(r):
        j=r.request.post_data_json
        r.fulfill(json=dict(ok=True,claims=['负责校园问答助手的检索模块'],support='我用 Redis 缓存热点结果',usage=[100,40],
            rows=[dict(dim='技术理解',quote='缓存热点结果',score=78,reason='给出具体方法')],tip='补充压测环境'))
    p.route('**/turn',reply)
    test_support.preview(p)
    p.click('#sample')
    return b,p

def answer(p):
    p.fill('#answer',ANSWER)
    p.click('#send')
    p.wait_for_function("!busy")

def test_adaptive():
    with sync_playwright() as pl:
        b,p=setup(pl)
        p.click('#adaptive')
        p.wait_for_selector('#answer')
        seen=[]
        while p.locator('#answer').count():
            n=p.evaluate('s.node')
            seen.append(n['kind'])
            if n['kind']=='fault':assert '缓存' in n['q']
            if n['kind']=='gap':assert n['target']['dim']=='问题分析'
            if n['kind']=='post':assert '幂等' in p.inner_text('.lesson')
            assert len(seen)<=10
            assert p.evaluate('document.body.scrollWidth<=innerWidth')
            answer(p)
        assert seen[-4:]==['pre','post','transfer','fix']
        assert '有回答支持' in p.inner_text('#left')
        assert p.evaluate('s.graph.some(g=>g.coverage===1)')
        with p.expect_download() as d:p.click('#json')
        data=json.loads(d.value.path().read_text(encoding='utf8'))
        assert data['turns'][-1]['feedback']
        b.close()

def test_review_timeline():
    with sync_playwright() as pl:
        b,p=setup(pl)
        seen=[]
        def fake(route):
            body=route.request.post_data_json
            judge=body['judge']
            seen.append(judge)
            assert judge!='secondary' or not body.get('conflict')
            route.fulfill(json=dict(ok=True,usage=[30,10],claims=['负责校园问答助手的检索模块'],
                rows=[dict(dim='技术理解',score={'primary':90,'secondary':50,'resolve':73}[judge],quote='缓存热点结果',reason='技术说明')]))
        p.route('**/turn',fake)
        p.click('.policy summary')
        p.check('#dual')
        p.check('#audioConsent')
        p.click('#adaptive')
        p.wait_for_selector('#answer')
        p.evaluate('s.seconds=12;rememberPCM(new ArrayBuffer(32000))')
        answer(p)
        assert seen==['primary','primary','secondary','resolve']
        assert p.evaluate('s.turns[0].rows[0].score')==73
        p.once('dialog',lambda d:d.accept())
        p.click('#end')
        p.wait_for_function('document.querySelector("audio")?.duration===1')
        p.click('.trail button')
        inputs=iter(['技术理解','82','重新核对实现说明'])
        p.on('dialog',lambda d:d.accept(next(inputs)))
        p.click('.adjust')
        assert '82.0' in p.inner_text('h1')
        assert p.evaluate('s.turns[0].edits[0].before')==73
        assert p.evaluate('clips("count")')==1
        p.evaluate('window.confirm=()=>true')
        p.click('#clear')
        p.wait_for_selector('#start')
        assert p.evaluate('clips("count")')==0
        b.close()

def test_limits():
    with sync_playwright() as pl:
        b,p=setup(pl)
        p.click('.policy summary')
        p.fill('#limit-calls','2')
        p.press('#limit-calls','Tab')
        p.click('#adaptive')
        answer(p)
        assert p.evaluate("s.page===2 && s.calls===2 && s.turns.length===1")
        assert '次数已用完' in p.inner_text('#right')
        assert p.evaluate("s.limits.calls=25;config.usageOnly=false;config.remote=true;config.rates=[100,100];blocked().includes('预算')")
        b.close()

def test_model_routing_and_claim_check(monkeypatch):
    from fastapi.testclient import TestClient
    import app
    import httpx
    seen=[]
    async def respond(self,url,**kwargs):
        seen.append(kwargs['json']['model'])
        content=dict(support='未出现的引文',rows=[],tip='请复核')
        return httpx.Response(200,request=httpx.Request('POST',url),json={'response':json.dumps(content)})
    monkeypatch.delenv('CHAT_URL',raising=False)
    monkeypatch.delenv('REVIEW_URL',raising=False)
    monkeypatch.setattr(app,'remote',False)
    monkeypatch.setattr(app,'review_model','independent-test')
    monkeypatch.setattr(app.httpx.AsyncClient,'post',respond)
    c=test_support.staff_client()
    for judge in ['primary','secondary','resolve']:
        result=c.post('/turn',json=dict(adaptive=True,stage=3,role='开发',material='负责开发',claim='负责开发',answer=ANSWER,dims=['技术理解'],judge=judge))
        assert result.json()['ok'] and not result.json()['support']
    assert seen==[app.model,'independent-test',app.model]

def test_queue_and_budget_timeout():
    with sync_playwright() as pl:
        b,p=setup(pl)
        p.click('#adaptive')
        p.wait_for_selector('#answer')
        assert p.evaluate("""()=>{
            const initial=s.turns
            s.turns=[...s.claims.map(claim=>({kind:'claim',claim,a:'项目',rows:[]})),{kind:'scale',a:'采用消息队列',rows:[]}]
            const question=planNext()
            s.turns=initial
            return question.kind==='fault'&&question.q.includes('重复投递')
        }""")
        p.evaluate("s.seconds=s.limits.minutes*60-1")
        p.wait_for_selector('#json',timeout=4500)
        assert '答题时间已用完' in p.inner_text('#right')
        b.close()


def test_chooser():
    with sync_playwright() as pl:
        b,p=setup(pl)
        assert not p.locator('#models').count()
        p.select_option('#mainChoice','review')
        assert p.input_value('#reviewChoice')=='main'
        p.select_option('#mainChoice','local-4b')
        p.select_option('#reviewChoice','local-14b')
        assert p.is_checked('#dual')
        p.reload()
        p.wait_for_selector('#mainChoice')
        assert p.input_value('#mainChoice')=='local-4b'
        assert '仅在本机' in p.inner_text('#destinations')
        assert p.evaluate('document.body.scrollWidth<=innerWidth')
        with p.expect_request('**/turn') as req:p.click('#adaptive')
        assert req.value.post_data_json['main_slot']=='local-4b'
        assert req.value.post_data_json['review_slot']=='local-14b'
        b.close()
