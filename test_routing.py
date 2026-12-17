import test_support
import json
import httpx
import pytest
from fastapi.testclient import TestClient
import app, providers

@pytest.mark.parametrize("failure,switched",[(429,True),(503,True),(402,True),("timeout",True),(400,False)])
def test_routes(monkeypatch,failure,switched):
    for i in range(1,4):
        monkeypatch.setenv(f"CHAT_KEY{i}",f"mock{i}")
    monkeypatch.setenv("CHAT_URL","https://token.sensenova.cn/v1")
    monkeypatch.setenv("REVIEW_URL","https://api.hzapi.vip/v1")
    monkeypatch.setenv("REVIEW_BACKUP_URL","https://www.codex789.com/v1")
    monkeypatch.setattr(app,"model","sensenova-6.8-flash")
    monkeypatch.setattr(app,"review_model","deepseek-v4.1-flash-1214")
    monkeypatch.setattr(providers,"ADMIN",False)
    seen=[]
    async def fake(self,url,**kw):
        auth=kw['headers']['Authorization']
        host=httpx.URL(url).host
        seen.append((host,auth))
        req=httpx.Request("POST",url)
        if host=='api.hzapi.vip':
            if failure=='timeout':raise httpx.ReadTimeout('timeout',request=req)
            return httpx.Response(failure,request=req,json={})
        return httpx.Response(200,request=req,json={'choices':[{'message':{'content':json.dumps(dict(rows=[],support='',tip=''))}}],'usage':{'prompt_tokens':20,'completion_tokens':5}})
    monkeypatch.setattr(httpx.AsyncClient,"post",fake)
    c=test_support.staff_client()
    body=dict(adaptive=True,stage=3,role="开发",material="测试",dims=["技术"],answer="测试回答")
    for judge in ['primary','resolve','secondary']:
        d=c.post('/turn',json=dict(body,judge=judge)).json()
    assert bool(d.get('backupUsed'))==switched
    assert d['ok']==switched
    assert seen==[('token.sensenova.cn','Bearer mock1')]*2+[('api.hzapi.vip','Bearer mock2')]+([('www.codex789.com','Bearer mock3')] if switched else [])
    assert not c.post('/turn',json=dict(body,judge="secondary",allow_backup=False)).json().get('backupUsed')
    assert seen[-1][0]=='api.hzapi.vip'

def test_select_models(monkeypatch):
    monkeypatch.setenv('LOCAL_QWEN','1')
    monkeypatch.setenv('CHAT_URL','https://token.sensenova.cn/v1')
    monkeypatch.setenv('REVIEW_URL','https://api.hzapi.vip/v1')
    monkeypatch.setenv('REVIEW_BACKUP_URL','https://www.codex789.com/v1')
    monkeypatch.setattr(providers,'ADMIN',False)
    for i in range(1,4):
        monkeypatch.setenv(f'CHAT_KEY{i}',f'dummy{i}')
    seen=[]
    async def fake(self,*args,**kwargs):
        seen.append((self.model,self.key,self.url))
        if self.key=='dummy2':raise TimeoutError()
        return '{"rows":[]}',[3,4]
    monkeypatch.setattr(providers.Provider,'call',fake)
    client=test_support.staff_client()
    body=dict(adaptive=True,answer='提交回答',role='研发',material='材料',dims=['技术'],main_slot='review',review_slot='local-4b')
    for judge in ['primary','secondary','resolve']:
        result=client.post('/turn',json=dict(body,judge=judge)).json()
        assert result['ok']
        assert bool(result.get('backupUsed'))==(judge!='secondary')
    assert [x[1] for x in seen]==['dummy2','dummy3','','dummy2','dummy3']
    assert seen[2][0]=='qwen3:4b'
    assert client.post('/turn',json=dict(body,main_slot='custom')).status_code==422
    assert client.post('/turn',json=dict(body,main_slot='local-4b',judge='secondary')).status_code==422
    assert 'dummy' not in client.get('/config').text
