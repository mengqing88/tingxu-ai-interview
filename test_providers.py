import pytest
from providers import Provider

@pytest.mark.parametrize("protocol,path,auth,data",[
    ("openai","/v1/chat/completions","Authorization",dict(choices=[{"message":{"content":"{}"}}],usage=dict(prompt_tokens=10,completion_tokens=2))),
    ("claude","/v1/messages","x-api-key",dict(content=[dict(type="text",text="{}")],usage=dict(input_tokens=10,output_tokens=2))),
    ("gemini","/v1beta/models/demo:generateContent","x-goog-api-key",dict(candidates=[{"content":{"parts":[{"text":"{}"}]}}],usageMetadata=dict(promptTokenCount=10,candidatesTokenCount=2))),
    ("ollama","/api/generate","Authorization",dict(response="{}",prompt_eval_count=10,eval_count=2))
])
def test_protocol(protocol,path,auth,data):
    provider=Provider(protocol=protocol,url="https://example.org",model="demo",key="secret-placeholder")
    headers,body=provider.payload("system","user",{})
    assert provider.endpoint()=="https://example.org"+path
    assert "secret-placeholder" in headers[auth] and "secret-placeholder" not in str(body)
    assert provider.parse(data)==("{}",[10,2])
    assert provider.model_copy(update={"url":provider.endpoint()}).endpoint()==provider.endpoint()

def test_bounded_scoring():
    for host,model in [('token.sensenova.cn','sensenova-6.8-flash'),('www.codex789.com','deepseek-v4.1-flash-1214')]:
        p=Provider(protocol='openai',url='https://'+host+'/v1',model=model)
        assert p.payload('','',{})[1]['thinking']=={'type':'disabled'}
        other=p.model_copy(update={'url':'https://example.org/v1'})
        assert 'thinking' not in other.payload('','',{})[1]
        assert p.parse(dict(choices=[dict(message=dict(reasoning='x'),finish_reason='length')],
                            usage=dict(prompt_tokens=10,completion_tokens=850)))==('',[10,850])

def test_local_and_compatibility():
    p=Provider(protocol="openai",url="http://127.0.0.1:9000/v1/",model="custom",json_mode=False)
    assert p.endpoint()=="http://127.0.0.1:9000/v1/chat/completions"
    assert "response_format" not in p.payload("","",{})[1]
    for url in ["http://external.invalid","https://user:pass@example.com","https://example.com?key=x"]:
        with pytest.raises(ValueError):Provider(protocol="openai",url=url,model="model")

def test_local_settings(tmp_path,monkeypatch):
    import providers
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    monkeypatch.setattr(providers,"STORE",tmp_path/"data"/"settings.json")
    monkeypatch.setattr(providers,"ADMIN",True)
    service=FastAPI()
    providers.register(service)
    client=TestClient(service,base_url="http://localhost")
    headers={"X-Tingxu-Settings":"1","Origin":"http://localhost"}
    path="/settings/models"
    cfg=dict(protocol="openai",url="https://example.org/v1",model="sample",key="fake-test-key")
    data=dict(action="save",role="primary",settings=cfg)
    assert client.post(path,json=data).status_code==403
    res=client.post(path,json=data,headers=headers)
    assert res.json()["primary"]["hasKey"] and cfg["key"] not in res.text
    assert providers.read_store()["primary"].key==cfg["key"]
    cfg.update(url="https://other.invalid",key="")
    data["reuse"]=True
    assert client.post(path,json=data,headers=headers).status_code==400
    monkeypatch.setattr(providers,"ADMIN",False)
    assert not providers.read_store()
    locked=FastAPI()
    providers.register(locked)
    assert TestClient(locked).get(path).status_code==404

def test_prices_and_roles(monkeypatch):
    import providers
    monkeypatch.setenv("CHAT_URL","http://localhost:11434/v1")
    monkeypatch.setenv("REVIEW_URL","https://example.org")
    monkeypatch.setenv("REVIEW_PROTOCOL","gemini")
    monkeypatch.setenv("REVIEW_INPUT_PRICE","2")
    monkeypatch.setenv("REVIEW_OUTPUT_PRICE","5")
    assert providers.env_provider(False,"demo").is_local()
    other=providers.env_provider(True,"review")
    assert other.rates==(2,5) and other.protocol=="gemini"
