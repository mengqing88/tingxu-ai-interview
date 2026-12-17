"""Local, invitation-bound interviews. Only server-owned state reaches the evaluator."""
import asyncio
import hashlib
import os
import json
import secrets
import sqlite3
import time
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path
from typing import Literal, Annotated

import quickjs
from fastapi import HTTPException, Request, Response, WebSocket
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, StringConstraints, ConfigDict
import providers

DB = Path('.model-data/interviews.sqlite3')
COOKIE = 'tingxu_session'
TTL = 12 * 3600


@contextmanager
def db():
    DB.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    con = sqlite3.connect(DB, isolation_level=None)
    con.row_factory = sqlite3.Row
    try:
        con.executescript("""
        CREATE TABLE IF NOT EXISTS users(
            id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, role TEXT, salt BLOB, digest BLOB);
        CREATE TABLE IF NOT EXISTS sessions(key TEXT PRIMARY KEY, uid INTEGER, expiry INTEGER);
        CREATE TABLE IF NOT EXISTS interviews(
            id INTEGER PRIMARY KEY, owner INTEGER, token TEXT UNIQUE, candidate INTEGER,
            state TEXT, version INTEGER DEFAULT 0, updated INTEGER, lease INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS failures(name TEXT, at INTEGER);
        CREATE TABLE IF NOT EXISTS question_queue(
            id INTEGER PRIMARY KEY AUTOINCREMENT, interview INTEGER NOT NULL, question TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS queue_order ON question_queue(interview,id);
        """)
        with con:
            yield con
    finally:
        con.close()


def require(condition, code=403, detail='无权访问'):
    if not condition:
        raise HTTPException(code, detail)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def identity(req):
    token = req.cookies.get(COOKIE)
    if token:
        with db() as c:
            return c.execute('SELECT id,name,role FROM users JOIN sessions ON uid=id WHERE key=? AND expiry>?',
                             (digest(token), time.time())).fetchone()


def user(req, role=None):
    u = identity(req)
    require(u, 401, '请重新登录')
    require(not role or u['role'] == role)
    return u


class Login(BaseModel):
    mode: Literal['register', 'login']
    name: str = Field(pattern=r'^[\p{L}\p{N}_.-]{2,32}$')
    password: str = Field(min_length=8, max_length=128)
    token: str = Field('', max_length=80)
    role: Literal['interviewer', 'candidate']


class Limits(BaseModel):
    minutes: int = Field(30, ge=1, le=120)
    calls: int = Field(25, ge=2, le=80)
    threshold: int = Field(15, ge=1, le=100)
    follow: int = Field(2, ge=0, le=4)
    heavy: int = Field(3, ge=0, le=12)
    yuan: float = Field(1, ge=0, le=1000)
    dual: bool = False


class Brief(BaseModel):
    text: str = Field(max_length=1500)
    name: str = Field(max_length=100)


class Rubric(BaseModel):
    dims: list[tuple[Annotated[str, StringConstraints(strip_whitespace=True,min_length=1,max_length=24)],
                     Annotated[int, Field(strict=True,ge=1,le=100)]]] = Field(min_length=1,max_length=6)


class ScoringUpdate(Rubric):
    version: int
    revision: int


class Invite(Rubric):
    role: str = Field(min_length=1, max_length=150)
    material: str = Field(min_length=1, max_length=6000)
    mainSlot: str
    reviewSlot: str = 'review'
    adaptive: bool = False
    limits: Limits
    instructions: Brief | None = None


class Event(BaseModel):
    at: str = Field(max_length=12)
    round: int = Field(ge=1)
    label: str = Field(max_length=80)


Metric = Annotated[float, Field(ge=0, le=1_000_000, allow_inf_nan=False)]


class Vision(BaseModel):
    frames: int = Field(ge=0, le=1000000)
    seconds: Metric
    absent: Metric
    multi: Metric
    turned: Metric
    head: Metric
    eyes: Metric
    offset: Metric
    shoulders: Metric
    maxTilt: Metric
    wrist: Metric
    moved: Metric
    events: list[Event] = Field(max_length=200)


class Correction(BaseModel):
    index: int = Field(ge=0)
    dim: str = Field(max_length=24)
    quote: str = Field(min_length=4,max_length=3000)
    score: int = Field(ge=0,le=100)
    reason: str = Field(min_length=1,max_length=500)


class ExtraQuestion(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True,min_length=1,max_length=500)]


class Action(BaseModel):
    model_config = ConfigDict(extra='forbid')
    action: Literal['start','answer','finish']
    version: int
    answer: str = Field('',max_length=3000)
    vision: Vision | None = None
    params: dict[str, Annotated[int, Field(ge=0,le=100)]] | None = Field(None,max_length=5)
    voice: int = Field(0,ge=0,le=10000)
    omniSessions: int = Field(0,ge=0,le=10000)
    omniTokens: int = Field(0,ge=0,le=10000000)


def registration_allowed(request):
    # Cloud registration only through the configured HTTPS host.
    site=os.getenv('TINGXU_SITE')
    if not site:
        return providers.local(request)
    return request.url.scheme=='https' and request.headers.get('host')==site


def authenticate(data, response, request):
    name = data.name
    now = int(time.time())
    with db() as c:
        c.execute('DELETE FROM failures WHERE at<?',(now-300,))
        require(c.execute('SELECT count(*) FROM failures WHERE name=?',(name.lower(),)).fetchone()[0]<10,
                429,'尝试次数过多，请稍后重试')
        found = c.execute('SELECT * FROM users WHERE name=?',(name,)).fetchone()
        salt = found['salt'] if found else secrets.token_bytes(16)
        hashed = hashlib.scrypt(data.password.encode(),salt=salt,n=2**15,r=8,p=1,maxmem=64*1024**2)
        if data.mode=='login' and not (found and found['role']==data.role and secrets.compare_digest(found['digest'],hashed)):
            c.execute('INSERT INTO failures VALUES(?,?)',(name.lower(),now))
            raise HTTPException(401,'账号、密码或登录身份不正确')
        c.execute('BEGIN IMMEDIATE')
        if data.mode=='register':
            if data.role=='candidate':
                require(data.token,403,'请使用邀请链接注册')
            else:
                require(registration_allowed(request) and not data.token,403,'请从面试官入口注册')
        if data.token:
            require(data.role=='candidate')
            invite=c.execute('SELECT id,candidate FROM interviews WHERE token=?',(data.token,)).fetchone()
            require(invite and (invite['candidate'] is None or
                    (data.mode=='login' and found['id']==invite['candidate'])),403,'邀请无效或已绑定其他账号')
        if data.mode!='login':
            require(not c.execute('SELECT 1 FROM users WHERE name=?',(name,)).fetchone(),409,'账号已存在，请登录')
            uid=c.execute('INSERT INTO users(name,role,salt,digest) VALUES(?,?,?,?)',
                          (name,data.role,salt,hashed)).lastrowid
        else:
            uid=found['id']
        if data.token:
            c.execute('UPDATE interviews SET candidate=?, updated=? WHERE id=? AND candidate IS NULL',(uid,now,invite['id']))
        token=secrets.token_urlsafe(32)
        c.execute('DELETE FROM sessions WHERE expiry<=? OR key=?',(now,digest(request.cookies.get(COOKIE,''))))
        c.execute('INSERT INTO sessions VALUES(?,?,?)',(digest(token),uid,now+TTL))
    response.set_cookie(COOKIE,token,max_age=TTL,httponly=True,samesite='strict',secure=request.url.scheme=='https')
    return {'id':invite['id'] if data.token else None}


def public_state(row):
    s=json.loads(row['state'])
    if s['page']==2:
        return {'page':2}
    result={k:s[k] for k in ('role','page','question','seconds','stage') if k in s}
    result.update(version=row['version'],count=len(s['turns']),lesson=(s.get('node') or {}).get('lesson'))
    for key in ('params','vision','voice','omniSessions','omniTokens'):
        if key in s:
            result[key]=s[key]
    return result


@lru_cache
def workflow():
    return '\n'.join(Path('web',f+'.js').read_text('utf8') for f in ('adaptive','review','prompts','workflow'))


async def advance(state, cfg, answer, evaluate):
    # Same workflow as the preview. JS has no network or file access. Only typed model calls cross the bridge.
    ctx=quickjs.Context()
    ctx.set_memory_limit(32*1024**2)
    ctx.set_time_limit(2)
    ctx.eval(workflow())
    ctx.set('inputJSON',json.dumps([state,cfg,answer],ensure_ascii=False))
    ctx.eval("""
        const [s,config,answer]=JSON.parse(inputJSON)
        let pending=null, reply, finished=false, failed=false
        const $=()=>({}), save=()=>{}, note=()=>{}, render=()=>{}, window={}
        const structuredClone=x=>JSON.parse(JSON.stringify(x))
        const AbortSignal={timeout:()=>null}
        const fetch=(_,options)=>new Promise(resolve=>{
            pending=options.body
            reply=data=>resolve({ok:true,json:async()=>JSON.parse(data)})
        })
        syncModels()
        if(s.adaptive && blocked()){budgetEnd(blocked());finished=true}
        else runRound(!s.page,answer,s.adaptive).then(()=>finished=true,()=>failed=true)
    """)
    while True:
        while ctx.execute_pending_job():
            pass
        if ctx.eval('finished'):
            result=json.loads(ctx.eval('JSON.stringify(s)'))
            if ctx.eval("!!(s.adaptive && s.page===2 && blocked())"):
                result['queueBlocked']=True
            return result
        payload=ctx.eval('pending')
        require(payload and not ctx.eval('failed'),503,'本轮处理失败，请重试')
        result=await evaluate(json.loads(payload))
        ctx.set('resultJSON',json.dumps(result,ensure_ascii=False))
        ctx.eval('pending=null;reply(resultJSON)')



def queue_state(c,iid,owner,editing=False):
    row=c.execute('SELECT state,lease FROM interviews WHERE id=? AND owner=?',(iid,owner)).fetchone()
    require(row,404,'找不到本场面试')
    state=json.loads(row['state'])
    if editing:
        require(state['page']==1,409,'仅可在面试进行中加题或撤回')
    items=c.execute('SELECT id,question FROM question_queue WHERE interview=? ORDER BY id',(iid,))
    return dict(page=state['page'],current=state['question'],extra='resume' in state,
                processing=row['lease']>time.time(),items=[dict(x) for x in items])


def dispatch(c,iid,state):
    # Select after inference, in the same write transaction as the versioned answer.
    if not state.pop('queueBlocked',False) and not state.get('early'):
        item=c.execute('SELECT id,question FROM question_queue WHERE interview=? ORDER BY id LIMIT 1',
                       (iid,)).fetchone()
        if item:
            state['resume']={k:state.get(k) for k in ('page','question','node')}
            state.update(page=1,question=item['question'],node=dict(kind='manual',label='面试官加题',
                         q=item['question'],queueId=item['id']))
            c.execute('DELETE FROM question_queue WHERE id=?',(item['id'],))
    if state['page']==2:
        state.pop('resume',None)
        c.execute('DELETE FROM question_queue WHERE interview=?',(iid,))


def scoring(c,iid,owner,change=None):
    row=c.execute('SELECT state,version FROM interviews WHERE id=? AND owner=?',(iid,owner)).fetchone()
    require(row,404,'找不到本场面试')
    state=json.loads(row['state'])
    require(state['page']==1,409,'仅可调整进行中的面试')
    rev=state.get('rubricRevision',0)
    if change:
        require(change.version==row['version'] and change.revision==rev,409,'轮次或设置已变化，请重新读取后再调整。')
        require(len(dict(change.dims))==len(change.dims),422,'维度名称不能重复')
        dims=change.model_dump(mode='json')['dims']
        rev+=1
        state.update(rubricRevision=rev,pendingDims=dims if dims!=state['dims'] else None)
        c.execute('UPDATE interviews SET state=? WHERE id=?',(json.dumps(state,ensure_ascii=False),iid))
    return dict(version=row['version'],revision=rev,round=len(state['turns'])+1,
                dims=state['dims'],pending=state.get('pendingDims'))


def apply_scoring(c,iid,state):
    # Re-read under the answer transaction so a concurrent edit during inference survives.
    latest=json.loads(c.execute('SELECT state FROM interviews WHERE id=?',(iid,)).fetchone()[0])
    state.pop('pendingDims',None)
    state['rubricRevision']=latest.get('rubricRevision',0)
    pending=latest.get('pendingDims')
    if pending and state['page']==1:
        state.setdefault('rubricHistory',[]).append(dict(round=len(state['turns'])+1,
            before=state['dims'],after=pending,at=int(time.time())))
        state['dims']=pending


def register(app, configuration, evaluate):
    @app.middleware('http')
    async def gate(req:Request, call_next):
        origin=req.headers.get('origin')
        if req.method!='GET' and origin and origin!=f"{req.url.scheme}://{req.headers.get('host')}":
            return JSONResponse({'detail':'来源不匹配'},status_code=403)
        path=req.url.path.rstrip('/')
        if path in ('/turn','/file','/invitations','/config','/settings/models'):
            u=identity(req)
            if not u or u['role']!='interviewer':
                return JSONResponse({'detail':'需要面试官账号'},status_code=403 if u else 401)
        response=await call_next(req)
        response.headers['Cache-Control']='no-store'
        response.headers['X-Frame-Options']='DENY'
        response.headers['Referrer-Policy']='no-referrer'
        return response

    @app.get('/account')
    def account(request:Request):
        u=identity(request)
        return dict(account=dict(u) if u else None)

    @app.post('/auth')
    def auth(data:Login,response:Response,request:Request):
        return authenticate(data,response,request)

    @app.post('/logout')
    def logout(request:Request,response:Response):
        with db() as c:
            c.execute('DELETE FROM sessions WHERE key=?',(digest(request.cookies.get(COOKIE,'')),))
        response.delete_cookie(COOKIE)
        return {}

    @app.post('/invitations')
    def create(request:Request,data:Invite):
        u=user(request,'interviewer')
        choices={x['id'] for x in configuration(request)['choices']}
        require(data.mainSlot in choices and (not (data.adaptive and data.limits.dual) or
                (data.reviewSlot in choices and data.reviewSlot!=data.mainSlot)),422,'请检查主评和复评模型设置')
        require(data.role.strip() and data.material.strip() and len(set(d for d,w in data.dims))==len(data.dims),
                422,'请填写岗位、材料和不重复的维度')
        state=dict(**data.model_dump(),page=0,seconds=0,turns=[],voice=0,calls=0,tokens=[0,0],
                   unknown=0,claims=[],stage=0,follow=False,draft='',question='')
        token=secrets.token_urlsafe(32)
        with db() as c:
            iid=c.execute('INSERT INTO interviews(owner,token,state,updated) VALUES(?,?,?,?)',
                          (u['id'],token,json.dumps(state,ensure_ascii=False),int(time.time()))).lastrowid
        return dict(id=iid,token=token)

    @app.post('/claim/{token}')
    def claim(request:Request,token:str):
        u=user(request,'candidate')
        with db() as c:
            c.execute('BEGIN IMMEDIATE')
            row=c.execute('SELECT id,candidate FROM interviews WHERE token=?',(token,)).fetchone()
            require(row and row['candidate'] in (None,u['id']),403,'邀请无效或已绑定其他账号')
            c.execute('UPDATE interviews SET candidate=?,updated=? WHERE id=? AND candidate IS NULL',
                      (u['id'],int(time.time()),row['id']))
            return dict(id=row['id'])

    @app.get('/interviews')
    def interviews(request:Request):
        u=user(request)
        owner=u['role']=='interviewer'
        column='owner' if owner else 'candidate'
        records=[]
        with db() as c:
            for row in c.execute(f"""SELECT i.id,token,updated,name,lease,
                json_extract(state,'$.page') page,json_extract(state,'$.role') role,
                json_array_length(state,'$.turns') count
                FROM interviews i LEFT JOIN users ON users.id=candidate
                WHERE i.{column}=? ORDER BY i.id DESC""",(u['id'],)):
                item={k:row[k] for k in ('id','role','updated','page','count')}
                if owner:
                    item.update(candidate=row['name'],processing=row['lease']>time.time())
                    if not row['name']:
                        item['token']=row['token']
                records.append(item)
        return records

    @app.get('/scoring/{iid}')
    def read_scoring(request:Request,iid:int):
        owner=user(request,'interviewer')['id']
        with db() as c:
            return scoring(c,iid,owner)

    @app.post('/scoring/{iid}')
    def edit_scoring(request:Request,iid:int,data:ScoringUpdate):
        owner=user(request,'interviewer')['id']
        with db() as c:
            c.execute('BEGIN IMMEDIATE')
            return scoring(c,iid,owner,data)

    @app.get('/queue/{iid}')
    def queue(request:Request,iid:int):
        owner=user(request,'interviewer')['id']
        with db() as c:
            c.execute('BEGIN')
            return queue_state(c,iid,owner)

    @app.post('/queue/{iid}')
    def enqueue(request:Request,iid:int,data:ExtraQuestion):
        owner=user(request,'interviewer')['id']
        with db() as c:
            c.execute('BEGIN IMMEDIATE')
            queue_state(c,iid,owner,True)
            c.execute('INSERT INTO question_queue(interview,question) VALUES(?,?)',(iid,data.question))
            return queue_state(c,iid,owner)

    @app.post('/queue/{iid}/withdraw/{qid}')
    def withdraw(request:Request,iid:int,qid:int):
        owner=user(request,'interviewer')['id']
        with db() as c:
            c.execute('BEGIN IMMEDIATE')
            queue_state(c,iid,owner,True)
            removed=c.execute('DELETE FROM question_queue WHERE interview=? AND id=?',(iid,qid))
            require(removed.rowcount,409,'该题已发出或已撤回')
            return queue_state(c,iid,owner)

    @app.get('/reports/{iid}')
    def report(request:Request,iid:int):
        u=user(request,'interviewer')
        with db() as c:
            row=c.execute('SELECT state,name FROM interviews LEFT JOIN users ON candidate=users.id WHERE interviews.id=? AND owner=?',
                          (iid,u['id'])).fetchone()
            require(row,404,'面试不存在')
            state=json.loads(row['state'])
            require(state['page']==2,409,'尚未提交')
            return dict(**state,candidate=row['name'],interviewId=iid)

    @app.post('/reports/{iid}/correct')
    def correct(request:Request,iid:int,data:Correction):
        u=user(request,'interviewer')
        with db() as c:
            c.execute('BEGIN IMMEDIATE')
            row=c.execute('SELECT state FROM interviews WHERE id=? AND owner=?',(iid,u['id'])).fetchone()
            require(row,404,'面试不存在')
            state=json.loads(row['state'])
            require(state['page']==2 and data.index<len(state['turns']))
            t=state['turns'][data.index]
            require(data.dim in dict(state['dims']) and len(data.quote.strip())>=4 and
                    data.quote in t['a'] and data.reason.strip(),422,'请检查维度、原文引用及复核依据')
            old=next((r for r in t['rows'] if r['dim']==data.dim),None)
            t.setdefault('edits',[]).append(dict(dim=data.dim,before=old['score'] if old else '未评分',
                after=data.score,reason=data.reason,original=old))
            t['rows']=[r for r in t['rows'] if r['dim']!=data.dim]+[dict(dim=data.dim,quote=data.quote,
                       score=data.score,reason='人工复核 · '+data.reason)]
            c.execute('UPDATE interviews SET state=? WHERE id=?',(json.dumps(state,ensure_ascii=False),iid))
        return {'ok':True}

    @app.get('/take/{iid}')
    def take(request:Request,iid:int):
        u=user(request,'candidate')
        with db() as c:
            row=c.execute('SELECT * FROM interviews WHERE id=? AND candidate=?',(iid,u['id'])).fetchone()
            require(row)
            result=public_state(row)
            if result['page']!=2:
                cfg=configuration(request)
                result.update(voiceEnabled=cfg['voice'],omni=cfg['omni'])
            return result

    @app.post('/take/{iid}')
    async def action(request:Request,iid:int,data:Action):
        u=user(request,'candidate')
        now=int(time.time())
        lease=now+420
        with db() as c:
            c.execute('BEGIN IMMEDIATE')
            row=c.execute('SELECT * FROM interviews WHERE id=? AND candidate=?',(iid,u['id'])).fetchone()
            require(row)
            state=json.loads(row['state'])
            require(state['page']!=2 and row['version']==data.version and row['lease']<=now,
                    409,'本轮已提交或正在处理中，请稍后刷新')
            require((data.action=='start')==(state['page']==0),409,'请刷新获取最新面试进度')
            require(data.action!='answer' or data.answer.strip(),422,'请输入回答')
            c.execute('UPDATE interviews SET lease=? WHERE id=?',(lease,iid))
        try:
            if data.action!='start':
                state['seconds']+=max(0,now-row['updated'])
                state['submittedAt']=state['seconds']
                for k in ('voice','omniSessions','omniTokens'):
                    state[k]=getattr(data,k)
                if data.vision and data.params:
                    state['vision']=data.vision.model_dump()
                    state['params']={k:data.params.get(k,v) for k,v in dict(yaw=30,hold=5,away=10,fps=5,multi=1).items()}
            if data.action=='finish':
                state.update(page=2,early=True,question='',node=None)
            else:
                cfg=configuration(request)
                require(state['mainSlot'] in {x['id'] for x in cfg['choices']},409,'模型配置发生变化，请联系面试官')
                async with asyncio.timeout(400):
                    state=await advance(state,cfg,data.answer.strip() if data.action=='answer' else '',evaluate)
            with db() as c:
                c.execute('BEGIN IMMEDIATE')
                if data.action!='start':
                    dispatch(c,iid,state)
                    apply_scoring(c,iid,state)
                changed=c.execute("""UPDATE interviews SET state=?,version=version+1,updated=?,lease=0
                                  WHERE id=? AND version=? AND lease=?""",
                                  (json.dumps(state,ensure_ascii=False),int(time.time()),iid,data.version,lease))
                require(changed.rowcount,409,'请刷新获取最新面试进度')
            return public_state(dict(state=json.dumps(state),version=data.version+1))
        finally:
            with db() as c:
                c.execute('UPDATE interviews SET lease=0 WHERE id=? AND version=? AND lease=?',(iid,data.version,lease))


def media_allowed(ws:WebSocket):
    u=identity(ws)
    if not u:
        return False
    if u['role']=='interviewer':
        return True
    with db() as c:
        return bool(c.execute("SELECT 1 FROM interviews WHERE candidate=? AND json_extract(state,'$.page')=1",
                              (u['id'],)).fetchone())

