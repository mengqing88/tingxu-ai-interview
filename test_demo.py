import test_support
import io
import pymupdf
from fastapi.testclient import TestClient
from docx import Document
import app


def test_files():
    client=test_support.staff_client()
    b=io.BytesIO()
    doc=Document()
    doc.add_paragraph('项目经历')
    doc.save(b)
    with pymupdf.open() as pdf:
        pdf.new_page().insert_text((50,50),'experience')
        data=pdf.tobytes()
    for name,raw,want in [('cv.docx',b.getvalue(),'项目经历'),('report.pdf',data,'experience'),('test.txt',b'test','test')]:
        assert want in client.post('/file',files={'file':(name,raw)}).json()['text']
    assert client.post('/file',files={'file':('bad.pdf',b'')}).status_code==400

def test_quotes():
    t=app.Turn(role='开发',material='开发',dims=['技术'],answer='我负责项目测试，构建了两百条样本验证检索质量。')
    r=dict(dim='技术',quote='负责项目测试',score=86,reason='给出了测试职责')
    assert not app.checked([dict(r,reason='未提及验证数据')],t)
    assert app.checked([r,dict(r,score=120),dict(r,quote='不在原文'),dict(r,dim='其他')],t)==[r]
    t.answer='负责项目测试'
    assert not app.checked([r],t)

def test_outage(monkeypatch):
    client=test_support.staff_client()
    async def fail(*args,**kwargs):
        raise TimeoutError
    monkeypatch.setattr(app.httpx.AsyncClient,'post',fail)
    data=client.post('/turn',json=dict(role='研发',dims=['技术'],material='研发')).json()
    assert not data['ok'] and data['question'] and not data['rows']

def test_mobile():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pl:
        browser=pl.chromium.launch()
        page=browser.new_page(viewport={'width':375,'height':812})
        test_support.preview(page)
        page.click('#sample')
        page.locator('.dim button').first.click()
        assert page.locator('.dim').count()==3
        assert page.evaluate('document.body.scrollWidth<=innerWidth')
        page.route('**/turn',lambda r:r.fulfill(json=dict(ok=True,question='请介绍项目',follow=False,rows=[])))
        page.click('#start')
        page.click('#send')
        assert '有效回答' in page.inner_text('#notice')
        page.fill('#answer','我的回答')
        page.reload()
        assert page.input_value('#answer')=='我的回答'
        page.route('**/turn',lambda r:r.abort())
        page.click('#send')
        page.get_by_text('请求中断',exact=False).wait_for()
        assert page.input_value('#answer')=='我的回答'
        page.on('dialog',lambda d:d.accept())
        page.click('#end')
        assert '暂不评分' in page.inner_text('#intro')
        browser.close()


def test_short_followup(monkeypatch):
    client=test_support.staff_client()
    async def fail(*args,**kwargs):
        raise TimeoutError
    monkeypatch.setattr(app.httpx.AsyncClient,'post',fail)
    body=dict(role='开发',material='开发',dims=['技术'],answer='做过',stage=1)
    first=client.post('/turn',json=body).json()
    assert first['follow'] and not first['rows']
    assert not client.post('/turn',json=dict(body,follow=True)).json()['follow']

def test_audio_and_weights():
    from playwright.sync_api import sync_playwright
    from pathlib import Path
    import json
    with sync_playwright() as pl:
        browser=pl.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+str(Path('test.wav').resolve())+'%noloop'])
        p=browser.new_page()
        test_support.preview(p)
        p.click('#sample')
        sent=[]
        def respond(route):
            req=route.request.post_data_json
            sent.append(req)
            rows=[dict(dim='技术理解',quote='负责项目测试',score=90),dict(dim='问题分析',quote='验证检索质量',score=60)] if req['answer'] else []
            route.fulfill(json=dict(ok=True,question='介绍项目',follow=False,rows=rows,usage=[100,20]))
        p.route('**/turn',respond)
        p.click('#start')
        p.click('#record')
        p.locator('#record.live').wait_for(timeout=15000)
        p.wait_for_timeout(5200)
        p.click('#record')
        p.locator('#answer:not([readonly])').wait_for()
        print(p.input_value('#answer'))
        assert '项目' in p.input_value('#answer')
        p.locator('#right summary').first.click()
        p.locator('input[type=range]').first.press('End')
        p.fill('#answer','我负责项目测试，构建了两百条样本验证检索质量。')
        p.click('#send')
        p.wait_for_function("document.querySelector('#grid').inert===false")
        assert sent[-1]['weights'][0]==100
        p.on('dialog',lambda d:d.accept())
        p.click('#end')
        with p.expect_download() as dl:p.click('#json')
        data=json.loads(dl.value.path().read_text(encoding='utf8'))
        assert data['score']=='83.1' and data['tokens']==[200,40]
        assert data['turns'][0]['settings'][0][1]==100
        browser.close()

def test_duplicate_question(monkeypatch):
    client=test_support.staff_client()
    import json
    question='如何验证检索效果？'
    async def reply(*args,**kwargs):
        payload=json.dumps(dict(question=question,rows=[],follow=False))
        return app.httpx.Response(200,request=app.httpx.Request('POST','http://local'),json={'response':payload})
    monkeypatch.delenv('CHAT_URL',raising=False)
    monkeypatch.delenv('REVIEW_URL',raising=False)
    monkeypatch.setattr(app,'remote',False)
    monkeypatch.setattr(app.httpx.AsyncClient,'post',reply)
    data=client.post('/turn',json=dict(role='开发',material='研发',dims=['技术'],question=question,answer='我对比了三组方案，分别在独立的测试集计算指标。',stage=1)).json()
    assert data['preset'] and data['question']!=question
