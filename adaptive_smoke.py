from playwright.sync_api import sync_playwright
from pathlib import Path
import json

answers={
'claim':'我负责校园问答的混合检索接口开发，把关键词与向量检索结果按排名融合。在两百条标注问题上对比，前五名命中率从百分之七十提升到百分之八十。',
'gap':'我用独立的两百条问题作为测试集，对照单路向量检索，固定模型版本和索引，观察命中率和响应延迟。',
'scale':'先从日志识别重复查询，再用 Redis 缓存热点结果，并发压测对比缓存命中率和延迟，超过阈值就限流。',
'fault':'我先限制进入数据库的流量，再检查缓存过期时间分布，增加随机过期时间并分批预热，最后核对错误率和数据库负载。',
'pre':'我会先在数据库中查询订单是否存在，如果已经存在就直接返回原来的订单。',
'post':'先查询再写入有竞争窗口，两个请求可能都查不到。我用唯一请求键和原子写入限制创建，重复请求复用原结果。',
'transfer':'用发券业务编号作唯一键，在同一数据库事务内登记编号并写入券记录，冲突时查询原结果，成功提交后才确认消息。',
'fix':'我会让发券和状态登记在同一个事务里完成，去重记录保留至少四十八小时，并在第二十三小时重放相同消息，验证只发一张券。'}
with sync_playwright() as pl:
    b=pl.chromium.launch()
    p=b.new_page()
    p.on('pageerror',lambda e:print(e))
    from getpass import getpass
    base='http://127.0.0.1:18878'
    login=p.request.post(base+'/auth',data=dict(mode='login',role='interviewer',
        name=input('本机面试官账号：'),password=getpass('密码：')))
    if not login.ok:raise RuntimeError('请先在本机初始化并确认面试官账号')
    p.goto(base+'/?create')
    p.wait_for_selector('#sample')
    assert not p.evaluate('fetch("/config").then(r=>r.json()).then(c=>c.remote)')
    p.fill('#mat','虚构示例。负责校园问答系统的混合检索接口开发。')
    p.click('#adaptive')
    for _ in range(12):
        p.wait_for_function('!busy',timeout=100000)
        if p.locator('#json').count():break
        kind=p.evaluate('s.node.kind')
        print(kind,p.inner_text('h1'),flush=True)
        p.wait_for_timeout(1200)
        p.fill('#answer',answers[kind])
        p.click('#send')
    with p.expect_download() as dl:p.click('#json')
    data=json.loads(dl.value.path().read_text(encoding='utf8'))
    assert data['turns'][-1]['kind']=='fix'
    print(data['score'],data['tokens'],data['calls'],[t['ok'] for t in data['turns']])
    dl.value.save_as('adaptive-report.json')
    p.pdf(path='adaptive-report.pdf',format='A4',print_background=True,margin=dict(top="12mm",bottom="12mm",left="10mm",right="10mm"))
    b.close()
