let currentId=null, version=0, poll
const invitation=()=>new URLSearchParams(location.hash.slice(1)).get('join')
const linkFor=token=>location.origin+'/#join='+encodeURIComponent(token)
const deskKey=()=> 'desk.'+account.name
async function api(path,data){
 const r=await fetch(path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
 const body=await r.json().catch(()=>({}))
 if(!r.ok){
 if(r.status===401&&account)location.replace('/')
 throw Error(typeof body.detail==='string'?body.detail:r.status===422?'请检查输入长度和参数范围。':'暂时无法处理，请重试。')
 }
 return body
}
function portalPage(html){
 clearInterval(poll)
 $('workspace').hidden=true
 $('portal').hidden=false
 $('portal').innerHTML=html
 $('clear').hidden=$('home').hidden=true
 $('logout').hidden=!account
 $('status').textContent=account?account.name:(['localhost','127.0.0.1'].includes(location.hostname)?'本机服务':'在线服务')
}
function showWorkspace(){
 clearInterval(poll)
 $('workspace').hidden=false
 $('portal').hidden=true
 $('home').hidden=false
 $('clear').hidden=account.role!=='interviewer'||!!reportId
}
function login(mode,role){
 const token=invitation(),reg=mode==='register'
 const title=reg?(token?'注册面试者账号':'注册面试官账号'):role==='candidate'?'面试者登录':'面试官登录'
 portalPage(`<div class="entrance"><div class="welcome"><small>TINGXU　/　AI INTERVIEW</small>
 <h1>${role==='candidate'?'欢迎参加面试':'听序面试工作台'}</h1>
 <p>${role==='candidate'?'登录后查看你的专属面试。支持文字作答、语音转写和中断后继续。':'从资料准备到面试复核，在一处管理邀请、答题进度和分析报告。'}</p>
 <div class="sound">${Array.from({length:56},(_,i)=>'<i style="height:'+Math.round(9+Math.sin(i*.21)**2*(40+Math.sin(i*3.9)*28)+i*.4)+'%"></i>').join('')}</div>
 </div><article><form id="loginForm">
 ${!token?'<div class="tabs"><button type="button" id="staff" class="'+(role==='interviewer'?'selected':'')+'">面试官</button><button type="button" id="guest" class="'+(role==='candidate'?'selected':'')+'">面试者</button></div>':''}
 <h2>${title}</h2><p>${reg&&!token?'新账号只能管理自己创建的面试。':token?'首次进入将把本场面试绑定到你的账号，请确认身份。':role==='candidate'?'新用户请从面试官提供的邀请链接注册。':'登录后可创建面试和查看报告。'}</p>
 <label for="username">账号</label><input id="username" autocomplete="username" required minlength="2" maxlength="32" pattern="[\\p{L}\\p{N}_.\\-]{2,32}" placeholder="2–32 位中文、字母、数字或 _ . -">
 <label for="password">密码</label><input id="password" type="password" autocomplete="${reg?'new':'current'}-password" minlength="8" maxlength="128" required placeholder="至少 8 位">
 ${reg?'<label for="repeat">确认密码</label><input id="repeat" type="password" autocomplete="new-password" required>':''}
 <p id="error" role="alert"></p><button id="enter" class="primary">${reg?(token?'注册并绑定面试':'注册并进入'):'登录　→'}</button>
 ${token||role==='interviewer'?'<button id="switch" class="text" type="button">'+(reg?'已有账号，直接登录':token?'首次参加，注册账号':'注册面试官账号')+'</button>':''}
 </form></article></div>`)
 if($('staff')){
 on('staff',()=>login('login','interviewer'))
 on('guest',()=>login('login','candidate'))
 }
 if($('switch'))on('switch',()=>login(reg?'login':'register',role))
 $('loginForm').onsubmit=async e=>{
 e.preventDefault()
 if($('repeat')&&$('repeat').value!==$('password').value)return $('error').textContent='两次密码不一致'
 $('enter').disabled=true
 try{
 const r=await api('/auth',{mode,role,token:token||'',name:$('username').value.trim(),password:$('password').value})
 location.replace(r.id?'/?take='+r.id:'/?desk')
 }catch(e){$('error').textContent=e.message;$('enter').disabled=false}
 }
}
function dashboard(){
 const staff=account.role==='interviewer'
 portalPage(`<div class="line dashboard"><div><small>${staff?'面试官工作台':'面试者中心'}</small><h1>${staff?'面试管理':'我的面试'}</h1></div>
 ${staff?'<button class="primary" id="create">＋ 创建面试</button>':''}</div>
 <article class="feed"><div class="line"><h2>面试列表</h2><small id="lastUpdate" role="status">正在更新</small></div><div id="rows"></div></article>`)
 if(staff)on('create',()=>location.assign('/?create'))
 let previous='',loading=false
 async function refresh(){
 if(loading)return
 loading=true
 try{
 const rows=await api('/interviews')
 $('lastUpdate').textContent='自动更新 · '+new Date().toLocaleTimeString()
 if(previous===JSON.stringify(rows))return
 previous=JSON.stringify(rows)
 $('rows').innerHTML=rows.map(r=>{
 const label=r.page===2?'已提交':r.processing?'处理中':r.page===1?'面试中':r.token?'待领取':'待开始'
 const action=staff?(r.page===2?'查看报告':r.token?'复制邀请链接':r.page===1?'实时加题':''):(r.page===2?'':r.page?'继续面试':'进入面试')
 return '<div class="entry"><div><b>'+esc(r.role)+'</b><p>#'+r.id+'　'+(staff?esc(r.candidate||'等待绑定')+' · ':'')+new Date(r.updated*1000).toLocaleString()+'</p></div><span class="badge state'+r.page+'">'+label+'</span><small>已答 '+r.count+' 轮</small><div>'+(staff&&r.page===1?'<button class="text" id="weights'+r.id+'">调整评分</button>':'')+(action?'<button id="item'+r.id+'">'+action+'</button>':'')+'</div></div>'
 }).join('')||'<div class="empty">'+(staff?'还没有面试。点击「创建面试」准备第一份邀请。':'暂无面试，请打开面试官提供的专属链接。')+'</div>'
 for(const r of rows)if($('weights'+r.id))on('weights'+r.id,()=>scoreEditor(r))
 for(const r of rows)if($('item'+r.id))on('item'+r.id,()=>staff&&r.page===1?questionQueue(r):r.token?copyLink(linkFor(r.token),$('item'+r.id)):location.assign('/?'+(staff?'report':'take')+'='+r.id))
 }catch(e){$('lastUpdate').textContent='连接中断，正在重试'}
 finally{loading=false}
 }
 refresh();poll=setInterval(refresh,3000)
}
async function copyLink(url,button){
 try{await navigator.clipboard.writeText(url);button.textContent='已复制';setTimeout(()=>button.textContent='复制邀请链接',2000)}
 catch{prompt('请复制面试链接',url)}
}
function invitePanel(){
 $('intro').innerHTML='<small>面试官　/　新建面试</small><h1>准备面试邀请</h1><p>设置材料、要求和模型，再生成专属链接。仅首次登录的面试者可绑定。</p>'
 $('left').insertAdjacentHTML('beforeend','<hr><h2>发出邀请</h2><label for="mode">面试方式</label><select id="mode"><option value="quick">快速面试 · 3 道主问题</option><option value="deep">自适应面试 · 多轮追问与复评</option></select><p>本机演示请在另一个浏览器或隐私窗口打开链接。仅保存文字、用量和可选的观察统计，不保存音视频。</p><button class="primary" id="invite">生成专属面试链接</button><div id="linkBox" hidden><label for="url">专属链接 · 请仅交给本人</label><input id="url" readonly><div class="actions"><button id="copy">复制邀请链接</button><button id="list">查看进度 →</button></div></div>')
 $('start').textContent='快速预演'
 $('adaptive').textContent='自适应预演'
 on('invite',async()=>{
 if(!s.material.trim()||!s.role.trim())return note('请填写岗位并导入材料。')
 freezeRequirements()
 const adaptive=$('mode').value==='deep'
 if(adaptive&&blocked())return note(blocked())
 $('invite').disabled=true
 try{
 const {role,material,dims,mainSlot,reviewSlot,limits,instructions}=s
 const r=await api('/invitations',{role,material,dims,mainSlot,reviewSlot,limits,instructions,adaptive})
 $('url').value=linkFor(r.token);$('linkBox').hidden=false
 $('invite').textContent='邀请已生成'
 on('copy',()=>copyLink($('url').value,$('copy')))
 on('list',()=>location.assign('/'))
 $('url').scrollIntoView({block:'center'})
 note()
 }catch(e){note(e.message);$('invite').disabled=false}
 })
}
function candidateTools(){
 $('intro').querySelector('small').innerHTML='第 '+(s.turns.length+1)+' 轮　<span id="timer">'+clock()+'</span>'
 $('left').querySelector('p').textContent='支持文字和语音，录音最长 3 分钟，停止后可校对。'
 $('send').textContent='提交回答 →'
 $('right').innerHTML='<h2>面试进度</h2><p>'+esc(s.role)+'</p><div class="box">已提交 '+s.turns.length+' 轮回答</div><p>已提交的回答自动保存。请在本页完成当前回答。</p><button id="end">提前结束面试</button>'
 if(s.lesson)$('answer').insertAdjacentHTML('beforebegin','<div class="box"><b>阅读材料</b><p>'+esc(s.lesson)+'</p></div>')
 on('end',()=>{if(confirm('仅保留已提交的回答，确认结束面试？'))candidateAction('finish')})
}
function drawCandidate(data){
 if(data.page===2){
 s.page=2;camera?.stop();duplex?.stop();window.speechSynthesis?.cancel()
 portalPage('<article class="success"><div>✓</div><h1>提交成功</h1></article>')
 $('home').hidden=false
 return
 }
 version=data.version
 if(!data.page){
 portalPage('<article class="ready"><small>面试邀请 · #'+currentId+'</small><h1>'+esc(data.role)+'</h1><p>可以打字或录音作答，摄像头可选。回答将交给面试官和所选模型分析，可能使用云端服务。请勿输入敏感信息。</p><p>每轮提交后保存进度，结束后无法修改。</p><p id="error"></p><button id="begin" class="primary">开始面试　→</button></article>')
 $('home').hidden=false
 on('begin',()=>candidateAction('start'))
 return
 }
 const params=s.params,vision=s.vision
 s={...fresh(),...data,turns:Array(data.count).fill({}),params:params||data.params,vision:vision||data.vision}
 showWorkspace()
 $('steps').innerHTML='<span class="active">面试进行中</span>'
 note();interview();mediaPanel();wave()
}
async function candidateAction(action,auto=false){
 if(busy||mic||(duplex&&auto!==true))return
 if(action==='answer'&&!s.draft.trim())return note('请输入回答或使用录音。')
 busy=true
 $('grid').inert=true
 if(action==='start'){$('begin').disabled=true;$('error').textContent='正在准备首题…'}
 else note('正在提交，请稍候…')
 window.speechSynthesis?.cancel()
 try{
 const {params,vision,voice,omniSessions,omniTokens}=s
 const result=await api('/take/'+currentId,{action,version,answer:action==='answer'?s.draft.trim():'',params,vision:vision?{...vision,events:vision.events.slice(-200)}:null,voice,omniSessions,omniTokens})
 drawCandidate(result);window.scrollTo(0,0)
 }catch(e){
 const msg=e.message==='Failed to fetch'?'连接中断，请检查网络并重试。':e.message
 if(action==='start'){$('begin').disabled=false;$('error').textContent=msg}
 else note(msg)
 }finally{busy=false;$('grid').inert=false}
}
async function boot(){
 const info=await api('/account')
 account=info.account
 const token=invitation()
 if(!account)return login(token?'register':'login',token?'candidate':'interviewer')
 const staff=account.role==='interviewer'
 $('status').textContent=account.name
 $('logout').hidden=false
 document.querySelector('.subtitle').textContent=staff?'面试官工作台':'面试者中心'
 if(token){
 if(staff)return portalPage('<article class="ready"><h2>当前为面试官账号</h2><p>请在另一个浏览器或隐私窗口打开邀请链接，使用面试者账号进入。</p><a href="/">返回面试列表</a></article>')
 portalPage('<article class="ready"><h2>确认领取邀请</h2><p>本场面试将绑定到账号「'+esc(account.name)+'」。</p><button id="claim" class="primary">确认并进入</button><p id="error"></p></article>')
 return on('claim',async()=>{try{const r=await api('/claim/'+encodeURIComponent(token),{});location.replace('/?take='+r.id)}catch(e){$('error').textContent=e.message}})
 }
 const q=new URLSearchParams(location.search)
 if(staff&&(q.has('create')||q.has('report'))){
 config=await api('/config')
 if(q.has('report')){
 reportId=Number(q.get('report'))
 s=await api('/reports/'+reportId)
 if(s.adaptive){s.graph=evidence();s.learning=compareLearning()}
 }else s=JSON.parse(sessionStorage.getItem(deskKey())||'null')||fresh()
 showWorkspace();render()
 if(reportId){
 $('intro').insertAdjacentHTML('afterbegin','<small>#'+reportId+'　'+esc(s.candidate)+'</small><br>')
 }
 return
 }
 if(!staff&&q.has('take')){
 currentId=Number(q.get('take'))
 const state=await api('/take/'+currentId)
 config={voice:state.voiceEnabled,omni:state.omni}
 return drawCandidate(state)
 }
 dashboard()
}
on('home',()=>location.assign('/'))
on('logout',async()=>{
 if(busy)return
 await api('/logout',{})
 sessionStorage.removeItem(deskKey())
 if(invitation())location.reload();else location.replace('/?login')
})
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
window.addEventListener('hashchange',()=>location.reload())
boot().catch(e=>portalPage('<article class="ready"><h2>无法进入</h2><p>'+esc(e.message)+'</p><a href="/">返回首页</a></article>'))


function questionQueue(row){
 const dialog=document.createElement('dialog')
 dialog.className='questions'
 dialog.innerHTML=`<div class="line"><h2>实时加题</h2><button id="dismiss" aria-label="关闭">关闭</button></div>
 <small>#${row.id}　${esc(row.candidate)} · ${esc(row.role)}</small>
 <div class="box"><b id="nowLabel">正在获取当前问题…</b><p id="nowQuestion"></p></div>
 <form id="addQuestion"><label for="extra">要补充的问题</label>
 <textarea required id="extra" maxlength="500" placeholder="例如，你当时是怎么验证方案有效的？"></textarea>
 <div class="actions"><small id="length">0 / 500</small><button class="primary" id="enqueue" disabled>＋ 加入队列</button></div></form>
 <p id="feedback" role="status"></p><hr>
 <div class="line"><h2 id="queued">待提问</h2><small id="queueStatus"></small></div>
 <ol id="pending"></ol><p>当前题提交后按顺序提问，问完继续原流程。已发出的题无法撤回。提前结束或预算耗尽时不再发题。</p>`
 document.body.append(dialog)
 const path='/queue/'+row.id
 let writing=false,reading=false,revision=0,active=false,previous=''
 function controls(){
 $('enqueue').disabled=writing||!active||!$('extra').value.trim()
 $('extra').readOnly=writing||!active
 $('pending').inert=writing
 }
 function paint(data){
 active=data.page===1
 $('queueStatus').textContent=active?'自动更新 · 每 2 秒':'面试已结束'
 $('nowLabel').textContent=!active?'面试已结束':(data.processing?'正在分析回答':'当前问题')+(data.extra?' · 面试官加题':'')
 $('nowQuestion').textContent=active?data.current:'可关闭此窗口，返回列表查看报告。'
 $('queued').textContent='待提问 · '+data.items.length
 const snapshot=JSON.stringify(data.items)
 if(previous!==snapshot){
 previous=snapshot
 $('pending').innerHTML=data.items.map(item=>'<li><div class="line"><span>'+esc(item.question)+'</span><button class="text" data-id="'+item.id+'">撤回</button></div></li>').join('')||'<li class="none">暂无排队问题</li>'
 }
 controls()
 if(!active)clearInterval(timer)
 }
 async function refresh(){
 if(reading||writing)return
 reading=true
 const ticket=revision
 try{
 const data=await api(path)
 if(dialog.open&&ticket===revision)paint(data)
 }catch(e){if(dialog.open)$('queueStatus').textContent='更新失败，正在重试'}
 finally{reading=false}
 }
 async function change(id){
 if(writing||!active)return
 const question=$('extra').value.trim()
 if(!id&&!question)return
 writing=true;revision++;controls()
 try{
 const data=await api(id?path+'/withdraw/'+id:path,id?{}:{question})
 if(!dialog.open)return
 if(!id){$('extra').value='';$('length').textContent='0 / 500'}
 $('feedback').textContent=id?'已撤回问题':'已加入队列，排在第 '+data.items.length+' 位'
 paint(data)
 }catch(e){if(dialog.open)$('feedback').textContent=e.message}
 finally{writing=false;if(dialog.open)controls()}
 }
 const timer=setInterval(refresh,2000)
 dialog.onclose=()=>{clearInterval(timer);dialog.remove()}
 on('dismiss',()=>dialog.close())
 $('extra').oninput=()=>{$('length').textContent=$('extra').value.length+' / 500';controls()}
 $('addQuestion').onsubmit=e=>{e.preventDefault();change()}
 $('pending').onclick=e=>{if(e.target.dataset.id)change(e.target.dataset.id)}
 dialog.showModal()
 refresh()
}

async function scoreEditor(row){
 const panel=document.createElement('dialog')
 panel.className='questions scoreEdit'
 panel.innerHTML=`<div class="line"><h2>调整评分</h2><button id="closeWeights">关闭</button></div>
 <small>#${row.id} · ${esc(row.candidate)} · ${esc(row.role)}</small>
 <p id="scoreRound">读取当前设置…</p><div id="criteria"></div>
 <div class="line"><button id="moreDim" class="text" disabled>＋ 新增维度</button><b id="sumWeight"></b></div>
 <p id="weightMsg" role="status"></p><div class="actions"><button id="refreshScore">重新读取</button>
 <button id="saveScore" class="primary" disabled>保存调整</button></div>`
 document.body.append(panel)
 panel.onclose=()=>panel.remove()
 on('closeWeights',()=>panel.close())
 panel.showModal()
 let dims=[],state
 const path='/scoring/'+row.id
 function summary(){
 $('sumWeight').textContent='权重合计 '+dims.reduce((n,d)=>n+d[1],0)
 $('moreDim').disabled=dims.length>=6
 }
 function draw(){
 $('criteria').innerHTML=dims.map(([name,w],i)=>`<div class="dim">
 <div class="line"><input aria-label="维度名称 ${i+1}" maxlength="24" value="${esc(name)}" placeholder="输入维度名称"><output>${w}</output><button class="text" ${dims.length===1?'disabled':''} aria-label="删除维度 ${i+1}">删除</button></div>
 <input type="range" aria-label="权重 ${i+1}" min="1" max="100" value="${w}"></div>`).join('')
 panel.querySelectorAll('.dim').forEach((el,i)=>{
 const [name,slider]=el.querySelectorAll('input')
 name.oninput=()=>dims[i][0]=name.value.trim()
 slider.oninput=()=>{el.querySelector('output').value=dims[i][1]=+slider.value;summary()}
 el.querySelector('button').onclick=()=>{dims.splice(i,1);draw()}
 })
 summary()
 }
 on('moreDim',()=>{dims.push(['',10]);draw();panel.querySelector('.dim:last-child input').focus()})
 async function sync(update){
 if(update&&(!dims.every(d=>d[0])||new Set(dims.map(d=>d[0])).size!==dims.length)){
 $('weightMsg').textContent='请填写所有维度，名称不能重复。';return
 }
 panel.inert=true
 try{
 const data=await api(path,update?{version:state.version,revision:state.revision,dims}:undefined)
 if(!panel.open)return
 state=data;dims=data.pending||data.dims;draw()
 $('scoreRound').textContent='当前第 '+data.round+' 轮。调整从下一轮开始，历史评分保留。'
 $('weightMsg').textContent=data.pending?'已保存，等待第 '+(data.round+1)+' 轮生效。若本题后结束，仍采用原设置。':'权重按比例折算。新增维度不追溯，移除的维度保留原始证据。'
 $('saveScore').disabled=false
 }catch(e){if(panel.open)$('weightMsg').textContent=e.message}
 finally{panel.inert=false}
 }
 on('refreshScore',()=>sync(false));on('saveScore',()=>sync(true))
 await sync(false)
}
