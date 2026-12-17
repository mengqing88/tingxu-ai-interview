import test_support
import asyncio, json
from playwright.sync_api import sync_playwright
from fastapi.testclient import TestClient
import app, omni

def test_disabled(monkeypatch):
    monkeypatch.setattr(omni,"KEY","")
    c=test_support.staff_client()
    assert not c.get('/config').json()['omni']
    from starlette.websockets import WebSocketDisconnect
    import pytest
    with pytest.raises(WebSocketDisconnect):
        with c.websocket_connect('/omni',headers={'origin':'http://testserver'}):
            pass

def test_bridge():
    sent,events=[],[]
    class Up:
        def __init__(self):
            self.replies=iter([dict(type="session.created"),dict(type="session.updated"),
             dict(type="response.audio.delta",delta="AQI="),dict(type="input_audio_buffer.speech_started"),
             dict(type="response.audio.delta",delta="AwQ="),
             dict(type="conversation.item.input_audio_transcription.delta",text="测试",stash="一"),
             dict(type="conversation.item.input_audio_transcription.completed",transcript="测试一")])
        async def send(self,x):sent.append(json.loads(x))
        async def recv(self):
            await asyncio.sleep(.001)
            return json.dumps(next(self.replies))
    class Browser:
        async def send_json(self,x):events.append(x)
        async def send_bytes(self,x):events.append(x)
        async def receive_bytes(self):
            if any(x['type']=='input_audio_buffer.append' for x in sent):await asyncio.sleep(60)
            return bytes(6400)
    asyncio.run(omni.bridge(Browser(),Up(),'测试问题'))
    assert [x['type'] for x in sent]==['session.update','conversation.item.create','response.create','input_audio_buffer.append']
    assert events==[{'type':'ready'},bytes([1,2]),{'type':'interrupt'},{'type':'partial','text':'测试一'},{'type':'final','text':'测试一'}]

def setup(pl):
    browser=pl.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    page=browser.new_page()
    page.on('pageerror',lambda e:print(e))
    page.on('console',lambda m:print(m.text[:220]) if m.type=='error' else None)
    page.route('**/turn',lambda r:r.fulfill(json=dict(ok=True,question='请介绍你的项目' if not r.request.post_data_json['answer'] else '',rows=[],follow=False)))
    test_support.preview(page)
    page.click('#sample')
    page.click('#start')
    page.wait_for_selector('#answer')
    return browser,page

def test_camera():
    with sync_playwright() as pl:
        b,p=setup(pl)
        p.locator('#away').press('Home')
        p.click('#cam')
        p.wait_for_function("s.vision?.seconds>1.2 || !camera",timeout=35000)
        print(p.inner_text('#camState'))
        assert p.evaluate('s.vision?.frames>1')
        assert '未检出' in p.inner_text('#event')
        p.evaluate("""()=>{let state={}; for(let i=0;i<6;i++)observe(s.vision,{count:1,yaw:35,tilt:8,motion:1},1,state,s.params)}""")
        assert p.evaluate('s.vision.turned===6 && s.vision.moved===6')
        p.on("dialog",lambda d:d.accept())
        p.click('#end')
        assert '视频观察' in p.inner_text('#right') and p.evaluate('camera===null')
        b.close()

def test_camera_errors_and_retry():
    with sync_playwright() as pl:
        b,p=setup(pl)
        p.evaluate("""()=>{
          const devices=navigator.mediaDevices, real=devices.getUserMedia.bind(devices)
          devices.getUserMedia=async options=>{
            window.calls++
            if(window.failure && !(window.failure==='AbortError' && window.calls===2))
              throw new DOMException('test',window.failure)
            return real(options)
          }
        }""")
        for error,count,text in [('NotAllowedError',1,'授权'),('NotFoundError',1,'未找到'),
                                 ('NotReadableError',2,'无法读取'),('NotSupportedError',1,'不支持')]:
            p.evaluate('e=>{window.failure=e;window.calls=0}',error)
            p.click('#cam')
            p.wait_for_function('!camera')
            assert text in p.inner_text('#camState')
            assert p.evaluate('window.calls')==count
            if error=='NotReadableError':
                assert p.is_visible('#camHelp code') and 'camera-edge.cmd' in p.inner_text('#camHelp')
        p.evaluate("window.failure='AbortError';window.calls=0")
        p.click('#cam')
        p.wait_for_function('s.vision?.frames>=2')
        assert p.evaluate('window.calls===2')
        p.click('#cam')
        assert p.evaluate("!camera && !document.querySelector('#video').srcObject")
        p.evaluate('window.failure=null')
        p.route('**/pose_landmarker_lite.task',lambda r:r.abort())
        p.click('#cam')
        p.wait_for_function('!camera')
        assert '姿态模型' in p.inner_text('#camState')
        assert p.evaluate("!document.querySelector('#video').srcObject")
        b.close()

def test_automatic():
    with sync_playwright() as pl:
        b,p=setup(pl)
        p.evaluate('config.omni=true;document.getElementById("talk").disabled=false')
        pcm=[]
        def route(ws):
            def message(data):
                if isinstance(data,str):
                    ws.send('{"type":"ready"}')
                    ws.send(bytes(4800))
                elif not pcm:
                    pcm.append(len(data))
                    ws.send('{"type":"interrupt"}')
                    ws.send('{"type":"final","text":"这是模拟回答"}')
            ws.on_message(message)
        p.route_web_socket('**/omni',route)
        p.click('#talk')
        p.wait_for_selector('#json',timeout=12000)
        assert pcm and p.evaluate("s.turns[0].a==='这是模拟回答' && duplex===null")
        b.close()

def test_empty_audio_and_zero_duration():
    with sync_playwright() as pl:
        b,p=setup(pl)
        def silence(ws):
            ws.on_message(lambda data: ws.send('{"text":"","done":true,"end":true}') if not data else None)
            ws.send('{"ready":true}')
        p.route_web_socket('**/voice',silence)
        p.click('#record')
        p.wait_for_selector('#record.live')
        p.click('#record')
        p.get_by_text('录音为空',exact=False).wait_for()
        assert p.input_value('#answer')=='' and p.is_enabled('#send')
        p.fill('#answer','可以改为文字作答')
        p.evaluate("""()=>{
          s.seconds=0
          s.turns=[{q:'测试',a:'回答示例',ok:true,rows:[{dim:'技术理解',quote:'回答示例',score:99,reason:'示例'}]}]
          s.page=2;render()
        }""")
        assert '暂不评分' in p.inner_text('#intro')
        assert '有效时长为零' in p.inner_text('#left')
        b.close()
