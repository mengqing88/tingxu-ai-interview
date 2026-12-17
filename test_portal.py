import secrets
from fastapi.testclient import TestClient
from playwright.sync_api import sync_playwright
import app, test_support

def account():
    return dict(name='guest'+secrets.token_hex(4),password=(secrets.token_urlsafe(16)),role='candidate')

def client():
    return TestClient(app.app,base_url='http://localhost')

def create(staff,deep=False):
    choices=staff.get('/config').json()['choices']
    return staff.post('/invitations',json=dict(role='Python 工程师',material='内部材料。负责搭建检索模块',dims=[['技术理解',100]],
        mainSlot=choices[0]['id'],reviewSlot=choices[1]['id'],adaptive=deep,
        instructions=dict(name='内部要求',text='内部考点'),limits=dict(dual=True))).json()

async def fake(t):
    score={'primary':91,'secondary':61,'resolve':78}[t.judge]
    return dict(ok=True,usage=[100,23],question='请讲一下你的项目？' if t.stage<3 else '',
        claims=['负责搭建检索模块'],follow=False,rows=[dict(dim='技术理解',score=score,quote='检索模块',reason='内部评分理由')] if t.answer else [],
        tip='内部建议')

def test_access_and_interview(monkeypatch):
    monkeypatch.setattr(app,'turn',fake)
    staff=test_support.staff_client()
    invitation=create(staff,True)
    iid=invitation['id']
    path=f'/take/{iid}'
    report=f'/reports/{iid}'
    guest,other=client(),client()
    cred=account()
    assert guest.get(report).status_code==401
    assert guest.post('/auth',json=dict(cred,mode='initialize',role='interviewer')).status_code==409
    assert guest.post('/auth',json=dict(cred,mode='register',role='interviewer',token=invitation['token'])).status_code==403
    assert guest.post('/auth',json=dict(cred,mode='register',token=invitation['token'])).status_code==200
    assert other.post('/auth',json=dict(account(),mode='register',token=invitation['token'])).status_code==403
    assert other.post('/auth',json=dict(account(),mode='register',token=create(staff)['token'])).status_code==200
    assert other.get(path).status_code==403
    assert other.post('/claim/'+invitation['token']).status_code==403
    assert guest.post('/turn',json={}).status_code==403
    assert guest.post('/invitations',json={}).status_code==403
    assert guest.get('/config').status_code==403
    assert guest.get(report).status_code==403
    assert staff.get(report).status_code==409
    start=dict(action='start',version=0)
    first=guest.post(path,json=start)
    assert first.json()['page']==1
    assert guest.post(path,json=start).status_code==409
    assert guest.post(path,json=dict(action='answer',version=1,answer='answer',rows=[])).status_code==422
    guest.post('/logout')
    assert guest.get(path).status_code==401
    assert guest.post('/auth',json=dict(cred,mode='login')).status_code==200
    assert guest.get(path).json()['version']==1
    answer=guest.post(path,json=dict(action='answer',version=1,answer='我负责检索模块，实际对照了两种不同的检索方法。'))
    for r in (first,answer,guest.get(path)):
        assert r.status_code==200
        assert not any(k in r.text for k in ('内部','score','ledger','rows','material','tip','audit'))
    assert guest.post(path,json=dict(action='finish',version=2)).json()=={'page':2}
    assert guest.get(path).json()=={'page':2}
    assert guest.get(report).status_code==403
    assert staff.get(report).json()['turns'][0]['rows'][0]['score']==78
    assert guest.post(path,json=start).status_code==409
    change=dict(index=0,dim='技术理解',quote='检索模块',score=82,reason='复查原文')
    assert guest.post(report+'/correct',json=change).status_code==403
    assert staff.post(report+'/correct',json=change).status_code==200
    assert staff.get(report).json()['turns'][0]['edits'][0]['before']==78

def test_two_browsers(monkeypatch):
    monkeypatch.setattr(app,'turn',fake)
    with sync_playwright() as pl:
        b=pl.chromium.launch()
        host=b.new_page()
        guest=b.new_page(viewport={'width':375,'height':812})
        for p in (host,guest):
            p.set_default_timeout(7500)
            p.on('pageerror',lambda err:print(err))
        host.goto(test_support.URL)
        host.fill('#username',test_support.STAFF['name'])
        host.fill('#password',test_support.STAFF['password'])
        host.click('#enter')
        host.click('#create')
        host.click('#sample')
        host.click('#invite')
        host.wait_for_selector('#url')
        url=host.input_value('#url')
        host.click('#list')
        guest.goto(url)
        cred=account()
        guest.fill('#username',cred['name'])
        guest.fill('#password',cred['password'])
        guest.fill('#repeat',cred['password'])
        guest.click('#enter')
        guest.click('#begin')
        guest.wait_for_selector('#answer')
        assert not guest.locator('#dims,#json,#dual').count()
        assert guest.evaluate('document.body.scrollWidth<=innerWidth')
        guest.wait_for_timeout(1100)
        for i in range(3):
            guest.fill('#answer','我负责检索模块，实际对照了两种不同的检索方法。')
            guest.click('#send')
            guest.wait_for_function('!busy')
            if i==0:
                guest.reload()
                guest.wait_for_selector('#answer')
                host.get_by_text(cred['name'],exact=False).first.wait_for()
        guest.wait_for_selector('.success')
        assert '提交成功' in guest.inner_text('body') and '内部建议' not in guest.inner_text('body')
        host.locator('.entry').filter(has_text=cred['name']).get_by_text('查看报告').click()
        host.wait_for_selector('#json')
        assert '91.0' in host.inner_text('#intro') and '内部建议' in host.inner_text('#left')
        b.close()

