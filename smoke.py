from playwright.sync_api import sync_playwright
import json
with sync_playwright() as pl:
    browser=pl.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    p=browser.new_page(viewport={"width":1350,"height":900})
    p.on('pageerror',lambda e:print(e))
    p.on('response',lambda r:print(r.json()) if r.url.endswith('/turn') else None)
    from getpass import getpass
    base='http://127.0.0.1:18878'
    login=p.request.post(base+'/auth',data=dict(mode='login',role='interviewer',
        name=input('本机面试官账号：'),password=getpass('密码：')))
    if not login.ok:raise RuntimeError('请先在本机初始化并确认面试官账号')
    p.goto(base+'/?create')
    p.wait_for_selector('#sample')
    assert not p.evaluate('fetch("/config").then(r=>r.json()).then(c=>c.remote)'), '仅限本地模型'
    p.click('#sample')
    p.screenshot(path='screen.png')
    p.click('#start')
    p.wait_for_selector('#answer',timeout=105000)
    p.click('#record')
    p.wait_for_timeout(3400)
    print(p.inner_text('#notice'))
    if '停止' in p.inner_text('#record'):p.click('#record')
    p.wait_for_timeout(1500)
    print(p.inner_text('#notice'))
    for i in range(5):
        a=['我负责校园问答的检索模块。因为课程名称相似导致误召回，我把关键词匹配与向量检索结合，再用排名融合排序。','我把课程号作为精确匹配条件，因为单用向量无法区分相似编号。我们在两百条标注问题上对比了两种方案。','纯向量的召回率为72%，混合检索达到86%，但延迟多了40毫秒，所以我让两路检索并发执行。','我用独立测试集计算前五条结果的命中率，并用超时模拟验证回退到关键词检索。','我抽查了五十条失败记录，发现同名课程占比最高，增加院系过滤后错误减少十条。'][i]
        p.fill('#answer',a)
        with p.expect_response('**/turn',timeout=105000):p.click('#send')
        p.wait_for_timeout(500)
        if p.locator('#json').count():break
    print(p.inner_text('#right'))
    with p.expect_download() as dl:p.click('#json')
    data=json.loads(dl.value.path().read_text(encoding='utf8'))
    print(data['score'],data.get('review'),data['coverage'])
    assert data['coverage']>0 and data['score']!='暂不评分'
    assert all(t['ok'] and t['rows'] for t in data['turns']) and data['review']
    assert len({t['q'] for t in data['turns']})==len(data['turns'])
    dl.value.save_as('sample-report.json')
    p.emulate_media(media='print')
    print(len(p.pdf(path='sample-report.pdf',format='A4')))
    browser.close()

