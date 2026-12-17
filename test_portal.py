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
    assert guest.post('/auth',json=dict(cred,mode='initialize',role='interviewer')).status_code==422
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
    another=client()
    other_staff=dict(account(),mode='register',role='interviewer')
    assert another.post('/auth',json=other_staff).status_code==200
    assert another.get('/interviews').json()==[]
    assert another.get(report).status_code==404
    assert another.post(report+'/correct',json=change).status_code==404
    assert another.get(f'/queue/{iid}').status_code==404
    assert another.post(f'/queue/{iid}',json=dict(question='他人加题')).status_code==404
    assert create(another)['id']!=iid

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
        host.click('#switch')
        registration=account()
        host.fill('#username',registration['name'])
        host.fill('#password',registration['password'])
        host.fill('#repeat',registration['password'])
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
        guest.fill('#answer','保留草稿')
        entry=host.locator('.entry').filter(has_text=cred['name'])
        entry.get_by_text('调整评分').click()
        host.locator('#criteria input[type=range]').first.press('End')
        host.click('#moreDim')
        host.locator('#criteria input[maxlength]').last.fill('故障恢复')
        host.click('#saveScore')
        host.get_by_text('已保存，等待第',exact=False).wait_for()
        host.click('#closeWeights')
        entry.get_by_text('实时加题').click()
        for q in ('请补充缓存方案','请补充验证方式'):
            host.fill('#extra',q)
            host.click('#enqueue')
            host.get_by_text(q,exact=True).wait_for()
        host.locator('#pending button').last.click()
        host.wait_for_function("document.querySelectorAll('#pending button').length===1")
        host.click('#dismiss')
        assert guest.input_value('#answer')=='保留草稿'
        for i in range(4):
            guest.fill('#answer','我负责检索模块，实际对照了两种不同的检索方法。')
            guest.click('#send')
            guest.wait_for_function('!busy')
            if i==0:
                guest.reload()
                guest.wait_for_selector('#answer')
                assert '请补充缓存方案' in guest.inner_text('#intro')
                host.get_by_text(cred['name'],exact=False).first.wait_for()
        guest.wait_for_selector('.success')
        assert '提交成功' in guest.inner_text('body') and '内部建议' not in guest.inner_text('body')
        host.locator('.entry').filter(has_text=cred['name']).get_by_text('查看报告').click()
        host.wait_for_selector('#json')
        assert '面试官加题' in host.inner_text('#left')
        assert '第 2 轮起' in host.inner_text('#rubricHistory')
        assert '故障恢复' in host.inner_text('#rubricHistory')
        assert '91.0' in host.inner_text('#intro') and '内部建议' in host.inner_text('#left')
        b.close()


def test_queue_during_inference(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    started, release = Event(), Event()
    async def delayed(t):
        if t.answer and not started.is_set():
            started.set()
            assert release.wait(15)
        return await fake(t)
    monkeypatch.setattr(app,'turn',delayed)
    staff,guest=test_support.staff_client(),client()
    invitation=create(staff,True)
    iid=invitation['id']
    path,queue=f'/take/{iid}',f'/queue/{iid}'
    guest.post('/auth',json=dict(account(),mode='register',token=invitation['token']))
    assert staff.post(queue,json=dict(question='未开始')).status_code==409
    guest.post(path,json=dict(action='start',version=0))
    assert guest.get(queue).status_code==403
    assert guest.post(queue,json=dict(question='test')).status_code==403
    assert staff.post(queue,json=dict(question='   ')).status_code==422
    def answer(version):
        return guest.post(path,json=dict(action='answer',version=version,answer='我参与检索模块开发并验证了多种方式的响应时间。')).json()
    with ThreadPoolExecutor(1) as pool:
        future=pool.submit(answer,1)
        assert started.wait(10)
        try:
            scoring=f'/scoring/{iid}'
            assert guest.get(scoring).status_code==403
            wrong=test_support.staff_client()
            assert wrong.post('/auth',json=dict(account(),role='interviewer',mode='register')).is_success
            assert wrong.get(scoring).status_code==404
            update=dict(version=1,revision=0,dims=[['新增',50]])
            assert guest.post(scoring,json=update).status_code==403
            assert wrong.post(scoring,json=update).status_code==404
            assert staff.post(scoring,json=dict(update,dims=[['新增',0]])).status_code==422
            assert staff.post(scoring,json=dict(update,dims=[['新增',10],['新增',20]])).status_code==422
            assert staff.post(scoring,json=update).status_code==200
            assert staff.post(scoring,json=update).status_code==409
            for q in ['问题甲','撤回这道题','问题乙']:
                data=staff.post(queue,json=dict(question=q)).json()
            a,b,_=data['items']
            assert staff.post(queue+'/withdraw/'+str(b['id'])).status_code==200
        finally:
            release.set()
        assert future.result()['question']=='问题甲'
    assert staff.post(queue+'/withdraw/'+str(a['id'])).status_code==409
    assert '问题乙' not in guest.get(path).text
    assert '新增' not in guest.get(path).text
    assert staff.get(scoring).json()['dims']==update['dims']
    assert answer(2)['question']=='问题乙'
    assert answer(3)['question']!='问题乙'
    assert not staff.get(queue).json()['items']
    guest.post(path,json=dict(action='finish',version=4))
    report=staff.get('/reports/'+str(iid)).json()
    assert report['turns'][0]['settings']==[['技术理解',100]]
    assert report['turns'][1]['settings']==update['dims']
    assert report['rubricHistory'][0]['round']==2
    assert staff.post(scoring,json=update).status_code==409
    assert [t['q'] for t in report['turns'][1:]]==['问题甲','问题乙']
    assert all(t['label']=='面试官加题' and t['rows'] for t in report['turns'][1:])
    assert staff.post(queue,json=dict(question='已结束')).status_code==409

def test_last_question_queue(monkeypatch):
    monkeypatch.setattr(app,'turn',fake)
    staff,guest=test_support.staff_client(),client()
    invitation=create(staff)
    iid=invitation['id']
    path,queue=f'/take/{iid}',f'/queue/{iid}'
    guest.post('/auth',json=dict(account(),mode='register',token=invitation['token']))
    guest.post(path,json=dict(action='start',version=0))
    def answer(version):
        return guest.post(path,json=dict(action='answer',version=version,answer='检索模块')).json()
    answer(1)
    answer(2)
    staff.post(queue,json=dict(question='最后补充'))
    assert answer(3)['question']=='最后补充'
    assert answer(4)=={'page':2}
    report=staff.get('/reports/'+str(iid)).json()
    assert len(report['turns'])==4 and report['turns'][-1]['kind']=='manual'
