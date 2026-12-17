"""Text model protocol adapters. Credentials stay out of prompts and responses."""
import json
import re
from urllib.parse import urlsplit, quote
import httpx
from pydantic import BaseModel, Field, field_validator, ConfigDict
from typing import Literal

class Provider(BaseModel):
    model_config=ConfigDict(str_strip_whitespace=True,extra="forbid")
    protocol:Literal["openai","claude","gemini","ollama"]
    url:str=Field(min_length=1,max_length=1024)
    model:str=Field(min_length=1,max_length=160)
    key:str=Field(default="",max_length=4096,repr=False)
    rates:tuple[float,float]=(0,0)
    json_mode:bool=True

    @field_validator("rates")
    @classmethod
    def valid_rates(cls,v):
        if not all(0<=n<=1_000_000 for n in v):
            raise ValueError("单价超出范围")
        return v

    @field_validator("url")
    @classmethod
    def valid_url(cls,v):
        u=urlsplit(v)
        if not u.hostname or u.username is not None or u.query or u.fragment or "\\" in v or any(c.isspace() for c in v):
            raise ValueError("地址不能包含账号、参数或片段")
        if u.scheme!="https" and not (u.scheme=="http" and u.hostname in ("localhost","127.0.0.1","::1","host.docker.internal")):
            raise ValueError("外部服务需要 HTTPS")
        if u.port==0:
            raise ValueError("端口无效")
        return v.rstrip("/")

    def is_local(self):
        return urlsplit(self.url).hostname in ("localhost","127.0.0.1","::1","host.docker.internal")

    def endpoint(self):
        path=urlsplit(self.url).path
        if self.protocol=="gemini":
            if path.endswith(":generateContent"):
                return self.url
            base=self.url if path else self.url+"/v1beta"
            return base+"/models/"+quote(self.model.removeprefix("models/"),safe="")+":generateContent"
        suffix={"openai":"/chat/completions","claude":"/messages","ollama":"/api/generate"}[self.protocol]
        if path.endswith(suffix):
            return self.url
        return self.url+("/v1" if not path and self.protocol!="ollama" else "")+suffix

    def payload(self,prompt,text,schema):
        headers={}
        messages=[dict(role="user",content=text)]
        if self.protocol=="claude":
            headers={"x-api-key":self.key,"anthropic-version":"2023-06-01"}
            body=dict(model=self.model,system=prompt,messages=messages,max_tokens=850)
        elif self.protocol=="gemini":
            headers={"x-goog-api-key":self.key}
            opts={"maxOutputTokens":850}
            if self.json_mode: opts["responseMimeType"]="application/json"
            body=dict(systemInstruction={"parts":[{"text":prompt}]},contents=[{"role":"user","parts":[{"text":text}]}],generationConfig=opts)
        else:
            if self.key: headers["Authorization"]="Bearer "+self.key
            if self.protocol=="openai":
                body=dict(model=self.model,messages=[dict(role="system",content=prompt),*messages],stream=False,max_tokens=850)
                # Keep the bounded JSON output budget available for evidence.
                if (urlsplit(self.url).hostname,self.model) in {
                    ("token.sensenova.cn","sensenova-6.8-flash"),
                    ("www.codex789.com","deepseek-v4.1-flash-1214"),
                }:
                    body["thinking"]={"type":"disabled"}
                if self.json_mode: body["response_format"]={"type":"json_object"}
            else:
                opts=dict(temperature=0.1,num_ctx=8192,num_predict=1200)
                body=dict(model=self.model,stream=False,format=schema,options=opts)
                if self.model.startswith("qwen3:"):
                    safe=text.replace("<","\\u003c")
                    body.update(raw=True,prompt=f"<|im_start|>system\n{prompt}<|im_end|>\n<|im_start|>user\n{safe}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n")
                    opts["stop"]=["<|im_end|>"]
                else:
                    body.update(system=prompt,prompt=text)
        return headers,body

    def parse(self,data):
        usage=data.get("usage") or {}
        if self.protocol=="claude":
            text="".join(p["text"] for p in data["content"] if p["type"]=="text")
            counts=[usage.get("input_tokens"),usage.get("output_tokens")]
        elif self.protocol=="gemini":
            text="".join(p.get("text","") for p in data["candidates"][0]["content"]["parts"] if not p.get("thought"))
            usage=data.get("usageMetadata") or {}
            counts=[usage.get("promptTokenCount"),usage.get("candidatesTokenCount")]
            if counts[1] is not None:counts[1]+=usage.get("thoughtsTokenCount",0)
        elif self.protocol=="ollama":
            text=data["response"]
            counts=[data.get("prompt_eval_count"),data.get("eval_count")]
        else:
            # On length termination the message may only contain reasoning.
            # Retain metering and let JSON validation reject the missing answer.
            text=data["choices"][0]["message"].get("content") or ""
            counts=[usage.get("prompt_tokens"),usage.get("completion_tokens")]
        return re.sub(r"^```(?:json)?\s*|\s*```$","",text.strip(),flags=re.I),counts

    async def call(self,prompt,text,schema,timeout=85):
        headers,body=self.payload(prompt,text,schema)
        proxy=None if self.is_local() else os.getenv("MODEL_HTTPS_PROXY") or None
        async with httpx.AsyncClient(trust_env=False,timeout=timeout,follow_redirects=False,proxy=proxy) as client:
            response=await client.post(self.endpoint(),json=body,headers=headers)
            response.raise_for_status()
            return self.parse(response.json())

import os
import tempfile
from pathlib import Path
from fastapi import Request, HTTPException

ROOT=Path(__file__).resolve().parent
STORE=ROOT/".model-data"/"providers.json"
names={"MODEL_ADMIN","INPUT_PRICE","OUTPUT_PRICE","REVIEW_INPUT_PRICE","REVIEW_OUTPUT_PRICE"}
names.update({"CHAT_KEY1","CHAT_KEY2","CHAT_KEY3","REVIEW_BACKUP_URL","BILLING_MODE","MODEL_HTTPS_PROXY"})
names.update(prefix+"_"+k for prefix in ("CHAT","REVIEW") for k in ("URL","MODEL","KEY","PROTOCOL","JSON_MODE"))
if (ROOT/".env").exists():
    for line in (ROOT/".env").read_text(encoding="utf-8-sig").splitlines():
        k,_,v=line.partition("=")
        if k in names:os.environ.setdefault(k,v.strip().strip("'\u0022"))
ADMIN=os.getenv("MODEL_ADMIN")=="1"

def env_provider(secondary,model):
    prefix="REVIEW" if secondary and os.getenv("REVIEW_URL") else "CHAT"
    url=os.getenv(prefix+"_URL")
    if not url:
        return Provider(protocol="ollama",model=model,url=os.getenv("OLLAMA_GENERATE_URL","http://127.0.0.1:11434/api/generate"))
    price="REVIEW_" if prefix=="REVIEW" else ""
    numbered={"CHAT":("https://token.sensenova.cn/v1","CHAT_KEY1"),"REVIEW":("https://api.hzapi.vip/v1","CHAT_KEY2")}
    allowed,slot=numbered[prefix]
    key=os.getenv(slot) if url.rstrip("/")==allowed else None
    return Provider(protocol=os.getenv(prefix+"_PROTOCOL") or "openai",url=url,model=model,
                    key=key or os.getenv(prefix+"_KEY",""),json_mode=os.getenv(prefix+"_JSON_MODE")!="0",
                    rates=[float(os.getenv(price+k) or 0) for k in ("INPUT_PRICE","OUTPUT_PRICE")])

def review_backup(primary):
    url=os.getenv("REVIEW_BACKUP_URL","").rstrip("/")
    if (not primary or primary.url!="https://api.hzapi.vip/v1" or
        url!="https://www.codex789.com/v1" or not os.getenv("CHAT_KEY3") or
        "secondary" in read_store()):
        return None
    return Provider(protocol="openai",model=primary.model,url=url,key=os.environ["CHAT_KEY3"],
                    json_mode=primary.json_mode)

def retryable(exc):
    if isinstance(exc,(httpx.TransportError,TimeoutError)):
        return True
    if not isinstance(exc,httpx.HTTPStatusError):
        return False
    code=exc.response.status_code
    return code in (401,402,403,408,429) or 500<=code<600 or (
        code==400 and any(t in exc.response.text.lower() for t in
                          ("insufficient_quota","insufficient_balance","余额不足","额度不足")))

def read_store():
    if not ADMIN or not STORE.exists():return {}
    return {k:Provider.model_validate(v) for k,v in json.loads(STORE.read_text("utf8")).items()}

def persist(profiles):
    STORE.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile("w",dir=STORE.parent,encoding="utf8",delete=False) as f:
        json.dump({k:v.model_dump() for k,v in profiles.items()},f)
    os.replace(f.name,STORE)

def local(request):
    host=request.headers.get("host","").lower()
    return bool(re.fullmatch(r"(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?",host))

def register(app):
    if not ADMIN:return
    @app.api_route("/settings/models",methods=["GET","POST"])
    async def settings(request:Request):
        if not local(request) or request.headers.get("x-tingxu-settings")!="1":
            raise HTTPException(403,"仅允许本机设置")
        current=read_store()
        if request.method=="POST":
            if request.headers.get("origin")!=str(request.base_url).rstrip("/"):
                raise HTTPException(403,"需要同源请求")
            try:
                data=await request.json()
                role=data["role"]
                if role not in ("primary","secondary"):raise ValueError
                if data["action"]=="reset":
                    current.pop(role,None)
                    persist(current)
                else:
                    p=Provider.model_validate(data["settings"])
                    old=current.get(role)
                    if data.get("reuse"):
                        if not old or (p.protocol,p.url)!=(old.protocol,old.url):
                            raise HTTPException(400,"地址或协议已变更，请重新填写密钥")
                        p.key=old.key
                    if data["action"]=="save":
                        current[role]=p
                        persist(current)
                    elif data["action"]=="test":
                        try:
                            content,usage=await p.call('仅返回 JSON {"ok":true}',"连通性检查",{"type":"object","properties":{"ok":{"type":"boolean"}},"required":["ok"]},25)
                            if json.loads(content).get("ok") is not True:raise ValueError
                            return {"ok":True,"usage":usage}
                        except httpx.HTTPStatusError as exc:
                            raise HTTPException(400,f"模型接口返回 HTTP {exc.response.status_code}，请检查地址、权限及模型名")
                        except Exception:
                            raise HTTPException(400,"连接失败或没有返回预期 JSON，请检查服务、协议与模型")
                    else:raise ValueError
            except (ValueError,TypeError,KeyError):
                raise HTTPException(400,"请检查协议、模型名、地址和单价。非本机地址需要 HTTPS。")
        return {k:dict(v.model_dump(exclude={"key"}),hasKey=bool(v.key)) for k,v in current.items()}
