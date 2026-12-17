const $=id=>document.getElementById(id),esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const fresh=()=>({page:0,role:'AI 应用开发实习生',material:'',dims:[['技术理解',35],['问题分析',30],['结果验证',20],['表达清晰度',15]],turns:[],draft:'',calls:0,tokens:[0,0],unknown:0,seconds:0,voice:0,stage:0,follow:false})
let s=JSON.parse(localStorage.getItem('tingxu')||'null')||fresh(),config={},busy=false,mic=null
function save(){localStorage.setItem('tingxu',JSON.stringify(s))}
function note(t=''){$('notice').textContent=t}
function on(id,fn){$(id).onclick=fn}
function icon(path){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>'}
const doc=icon('M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4'),sliders=icon('M3 6h5m4 0h9M3 17h10m4 0h4 M8 3h4v6H8z M13 14h4v6h-4z')
function wave(){
 const c=document.querySelector('canvas'),w=c.clientWidth,h=c.clientHeight
 c.width=w*2;c.height=h*2
 const ctx=c.getContext('2d');ctx.scale(2,2)
 let g=ctx.createLinearGradient(w*.36,0,w,0)
 ;['#446aff00','#496fff','#5be8ff','#ac95ff','#5373ff'].forEach((v,i)=>g.addColorStop(i/4,v))
 ctx.strokeStyle=g;ctx.lineWidth=.85
 for(let i=0;i<65;i++){
 ctx.beginPath();ctx.globalAlpha=.26+.25*Math.cos(i/11)**2
 for(let x=w*.36;x<w;x+=1){
 let t=x/w,a=i/64,b=Math.exp(-((t-.78)**2)/.033)
 ctx.lineTo(x,h*(.55+b*(.33*Math.sin(t*24+a*3.4)+.13*Math.cos(t*39-a*3)+.18*(a-.5))))}
 ctx.stroke()}
}
window.onresize=wave
function render(){
 syncModels();save();note()
 $('steps').innerHTML=['面试准备','实时面试','分析报告'].map((n,i)=>'<span class="'+(s.page>=i?'active':'')+'"><b>'+(s.page>i?'✓':i+1)+'</b>'+n+'</span>').join('<em></em>')
 ;[prepare,interview,report][s.page]()
 modelButton();releaseReplay();adaptiveUI();mediaPanel();reviewUI()
 promptPanel()
 wave()
}
function prepare(){
 $('intro').innerHTML='<small>✦　AI INTERVIEW</small><h1>准备一场智能面试</h1><p>导入候选人材料，设置评分维度，AI 将据此提问与追问。</p>'
 $('left').innerHTML=`<div class="line"><h2>${doc}面试资料</h2><button class="text" id="sample">载入示例 ↗</button></div>
 <label for="role">目标岗位</label><input id="role" maxlength="150" value="${esc(s.role)}">
 <label for="mat">简历与评估报告</label><input type="file" id="file" multiple hidden accept=".pdf,.txt,.md,.docx">
 <button class="drop" id="upload">${icon('M12 16V3m-5 5 5-5 5 5 M4 15v5h16v-5')}<span>点击上传材料<small>PDF、DOCX、TXT、MD · 每份 ≤ 5 MB</small></span></button>
 <textarea id="mat" maxlength="6000" placeholder="也可以直接粘贴简历、笔试报告或项目经历…">${esc(s.material)}</textarea>
 <div class="actions"><small id="count"></small><button id="start" class="primary">开始面试　→</button></div>`
 $('right').innerHTML=`<div class="line"><h2>${sliders}评分维度</h2><button class="text" id="add">＋ 添加维度</button></div><p>拖动滑块调整权重，系统将按比例折算。</p><div id="dims"></div><hr><div class="line">权重合计 <b id="total"></b></div><div class="box"><b>本场面试</b><br>3 道主问题 · 最多 2 次追问<br>支持中文语音转写和文字回答</div>`
 bindDimensions()
 function update(){s.material=$('mat').value;s.role=$('role').value;$('count').textContent=s.material.length+' / 6000 字';save()}
 $('mat').oninput=$('role').oninput=update;update()
 on('sample',()=>{if(s.material&&!confirm('替换现有材料为虚构示例？'))return
 $('mat').value='示例简历｜林晓，计算机专业。负责校园问答助手的检索模块，用 Python、FastAPI 和向量检索搭建原型，针对相似课程名称导致的误召回引入混合检索。\n笔试报告｜接口开发完成，有基础测试。建议进一步了解检索质量验证与超时降级。';update()})
 on('upload',()=>$('file').click())
 $('file').onchange=async e=>{
 $('adaptive').disabled=$('start').disabled=true
 try{for(let f of e.target.files){
 let data=new FormData();data.append('file',f)
 let r=await fetch('/file',{method:'POST',body:data,signal:AbortSignal.timeout(20000)}),j=await r.json()
 if(!r.ok){note(j.detail);break}
 $('mat').value=(s.material+'\n'+j.text).trim().slice(0,6000);update();note('请核对提取结果。PDF 最多读取前 20 页，材料合计保留前 6000 字。')
 }}catch{note('上传失败，可直接粘贴文字。')}finally{$('adaptive').disabled=$('start').disabled=false;e.target.value=''}}
 on('start',()=>{if(!s.material.trim()||!s.role.trim())return note('请填写岗位并导入材料，或载入示例。');submit()})
}
function bindDimensions(){
 function dims(){
 $('dims').innerHTML=s.dims.map(([d,n],i)=>`<div class="dim"><div class="line">${esc(d)}<output>${n}</output><button class="text" aria-label="删除${esc(d)}">×</button></div><input aria-label="${esc(d)}" type="range" min="1" max="100" value="${n}"></div>`).join('')
 function total(){if(s.adaptive&&s.page===1){s.graph=evidence();const graph=document.querySelector('.graph');if(graph)graph.outerHTML=graphHTML()}$('total').textContent=s.dims.reduce((a,d)=>a+d[1],0);save()}
 document.querySelectorAll('.dim').forEach((el,i)=>{
 el.querySelector('button').onclick=()=>{if(s.dims.length===1)return note('至少保留一个维度');s.dims.splice(i,1);dims()}
 el.querySelector('input').oninput=e=>{el.querySelector('output').value=s.dims[i][1]=+e.target.value;total()}
 });total()}
 dims()
 on('add',()=>{if(s.dims.length>=6)return note('最多六个维度')
 let d=prompt('输入可从回答中验证的维度名称（最多24字）')?.trim()
 if(!d)return
 if(d.length>24||s.dims.some(x=>x[0]===d))return note('名称重复或过长')
 s.dims.push([d,10]);dims()})
}
async function submit(auto=false,deep=false){
 if(busy||mic||(duplex&&auto!==true))return
 const first=s.page===0,answer=s.draft.trim()
 if(!first&&!answer)return note('未收到有效回答，请录音或输入文字。')
 if((deep||s.adaptive)&&blocked())return first?note(blocked()):budgetEnd(blocked())
 if(first)freezeRequirements()
 if(s.adaptive&&s.startedAt)s.submittedAt=Math.max(0,Math.floor((Date.now()-s.startedAt)/1000))
 busy=true;save()
 $('grid').inert=true;note(first?'正在阅读材料并生成首题…':'正在核对回答证据并决定下一问…')
 window.speechSynthesis?.cancel()
 const adaptive=deep||s.adaptive===true
 let stage=first?0:adaptive?3:s.stage+1
 try{
 const body={adaptive,claim:s.node?.claim||"",role:s.role,material:s.material,dims:s.dims.map(x=>x[0]),weights:s.dims.map(x=>x[1]),question:s.question||'',answer,stage,follow:s.follow,history:s.turns.map(t=>t.q+' '+t.a).join('\n').slice(-1800)}
 if(adaptive&&s.node?.lesson)body.history=(body.history+' 教学材料：'+s.node.lesson).slice(-1800)
 body.requirements=s.instructions?.text||''
 let j=await requestTurn(body)
 if(adaptive){
 if(!first)await review(j,body)
 advance(j,first,answer)
 if(!first)await archive(s.turns.at(-1))
 if(s.page===1&&blocked())return budgetEnd(blocked())
 if(s.page===1&&body.requirements)await tailorQuestion(body)
 }
 else{
 if(first)s.review=j.source?{source:j.source,focus:j.focus}:null
 if(!first)s.turns.push({settings:structuredClone(s.dims),q:s.question,a:answer,rows:j.rows,tip:j.tip,ok:j.ok})
 s.question=j.question;s.stage=j.follow?s.stage:stage;s.follow=j.follow;s.draft='';s.page=j.question?1:2
 s.degraded=!!j.question&&(!j.ok||j.preset)
 }
 render();window.scrollTo(0,0)
 if(s.node?.fallback)note(s.node.fallback)
 else if(!j.ok)note('模型超时或输出异常，已改用预设流程，本次未生成的评分留空。')
 }catch{save();note('请求中断，已保留输入。请重试或提前结束。')}
 finally{busy=false;$('grid').inert=false}
}
function clock(){return [Math.floor(s.seconds/60),s.seconds%60].map(v=>String(v).padStart(2,'0')).join(':')}
setInterval(()=>{if(s.page===1&&!document.hidden&&!busy){s.seconds++;$('timer').textContent=clock();save()
 if(s.adaptive&&s.seconds>=s.limits.minutes*60){
 if(mic){if(!$('record').disabled)mic.stop()}
 else{duplex?.stop();budgetEnd('答题时间已用完')}
 }}},1000)
function interview(){
 $('intro').innerHTML=`<small>第 ${s.stage+1} / 3 题 · ${s.follow?'追问':s.degraded?'预设问题':'AI 面试官'}　<span id="timer">${clock()}</span></small><h1 class="q">${esc(s.question)}</h1><button id="read">▷　朗读问题</button>`
 on('read',()=>{if(!window.speechSynthesis)return note('当前浏览器不支持朗读')
 speechSynthesis.cancel();let u=new SpeechSynthesisUtterance(s.question);u.lang='zh-CN';speechSynthesis.speak(u)})
 $('left').innerHTML=`<h2>${doc}你的回答</h2><p>录音最长 3 分钟，停止后可校对。少于 18 字的回答只作记录，不评分。</p><textarea id="answer" rows="8" maxlength="3000" placeholder="点击开始录音，或在这里输入回答…">${esc(s.draft)}</textarea><div class="actions"><button id="record">开始录音</button><button id="send" class="primary">${s.stage===2?'提交并生成报告':'提交回答 →'}</button></div>`
 $('answer').oninput=e=>{s.draft=e.target.value;save()}
 on('record',record);on('send',submit)
 $('right').innerHTML='<h2>'+sliders+'面试进度</h2><p>'+esc(s.role)+'</p>'+['项目经历','技术选择','效果验证'].map((x,i)=>'<div class="box">'+(i<s.stage?'✓ 已完成':i===s.stage?'● 进行中':'○ 待开始')+'　'+x+'</div>').join('')+'<p>本机浏览器自动保存进度，刷新可继续。</p><button id="end">提前结束并查看报告</button>'
 $('right').insertAdjacentHTML('beforeend','<hr><details><summary>调整评分维度和权重</summary><p>新维度从本轮开始采集证据。总分采用结束时的设置，历史记录保留。</p><button id="add" class="text">＋ 添加维度</button><div id="dims"></div>权重合计 <b id="total"></b></details>')
 bindDimensions()
 on('end',()=>{if(confirm('仅分析已提交的回答，确认结束？')){window.speechSynthesis?.cancel();s.page=2;s.early=true;render()}})
}
async function record(){
 if(mic)return mic.stop()
 if(!navigator.mediaDevices||!config.voice)return note('语音服务不可用，请使用 localhost 或 HTTPS，也可以打字作答。')
 window.speechSynthesis?.cancel()
 let stream,ctx,ws,timer,node,base=s.draft,received=false,alive=true
 const button=$('record')
 function clean(msg){
 if(!alive)return
 alive=false;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());ctx?.close();ws?.close()
 $('read').disabled=false;$('talk').disabled=!config.omni;mic=null;button.textContent='开始录音';button.className='';$('answer').readOnly=$('send').disabled=$('end').disabled=button.disabled=false;note(msg);save()
 }
 function stop(){
 if(!node)return clean('已取消录音。')
 node.port.postMessage('flush')
 button.disabled=true;clearTimeout(timer);timer=setTimeout(()=>clean('转写超时，请核对已有文字。'),5000)

 }
 $('read').disabled=true;$('talk').disabled=true;mic={stop};button.textContent='取消连接';$('answer').readOnly=$('send').disabled=$('end').disabled=true
 timer=setTimeout(()=>clean('连接超时，请重试或打字。'),15000)
 try{
 ctx=new AudioContext({sampleRate:16000});await ctx.resume()
 stream=await navigator.mediaDevices.getUserMedia({audio:true})
 if(!alive)return stream.getTracks().forEach(t=>t.stop())
 await ctx.audioWorklet.addModule('/pcm.js')
 if(!alive)return
 ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/voice')
 ws.onclose=()=>clean('语音连接中断，已保留已有文字。')
 ws.onmessage=e=>{
 if(!alive)return
 let m=JSON.parse(e.data)
 if(m.ready){
 node=new AudioWorkletNode(ctx,'pcm')
 ctx.createMediaStreamSource(stream).connect(node);node.connect(ctx.destination)
 node.port.onmessage=e=>{
 if(ws.readyState!==1)return
 if(!e.data.length){node.disconnect();stream.getTracks().forEach(t=>t.stop());node.port.onmessage=null}
 rememberPCM(e.data.buffer);ws.send(e.data.buffer)
 }
 clearTimeout(timer);timer=setTimeout(stop,179000);button.textContent='● 停止录音';button.className='live';s.voice++;note('正在实时转写…');return}
 if(m.text)received=true
 if(m.done)base+=m.text
 $('answer').value=s.draft=(base+(m.done?'':m.text)).slice(0,3000);save()
 if(m.end)clean(s.draft.length===3000?'已达到字数上限。':received?'请校对文字后提交。':'录音为空或未识别到语音，请重录或打字。')
 }
 }catch{clean('无法启动录音，请检查麦克风权限或使用文字。')}
}
function report(){
 const metrics=[]
 let weight=0,sum=0
 let list=s.dims.map(([d,w])=>{
 let rows=s.turns.flatMap(t=>t.rows).filter(x=>x.dim===d)
 let v=rows.reduce((n,x)=>n+x.score,0)/rows.length
 metrics.push({dim:d,weight:w,count:rows.length,mean:rows.length?+v.toFixed(1):null})
 if(rows.length){weight+=w;sum+=w*v}
 return '<div class="box line">'+esc(d)+' · 权重 '+w+'<b>'+(rows.length?v.toFixed(1):'证据不足')+'</b></div>'
 }).join('')
 let score=weight&&s.seconds? (sum/weight).toFixed(1):'暂不评分'
 $('intro').innerHTML=`<small>${s.early?'提前结束':'面试完成'} · 回答证据加权分</small><h1 class="score">${score}${typeof score==='string'&&weight&&s.seconds?' / 100':''}</h1><p>${esc(s.role)} · 已答 ${s.turns.length} 次 · ${clock()}</p>`
 $('left').innerHTML='<h2>'+doc+'逐题证据与建议</h2>'+s.turns.map((t,i)=>`<div class="box"><b>${i+1}. ${esc(t.q)}</b><p>${esc(t.a)}</p>${t.rows.map(r=>`<blockquote><b>${esc(r.dim)} · ${r.score} 分</b><p>“${esc(r.quote)}”</p>${esc(r.reason)}</blockquote>`).join('')|| (t.ok?'回答过短或缺少有效引用，待复核':'模型异常，待人工复核')}<p>建议 · ${esc(t.tip||'请补充具体行动、理由及验证结果。')}</p></div>`).join('')+(!s.turns.length?'<p>尚无有效回答，请重新面试。</p>':'')
 const covered=metrics.filter(m=>m.count).sort((a,b)=>b.mean-a.mean)
 const missing=metrics.filter(m=>!m.count).map(m=>m.dim)
 const coverage=Math.round(100*weight/s.dims.reduce((a,d)=>a+d[1],0))
 const strongest=covered[0], weakest=covered.at(-1)
 const advice=s.turns.find(t=>t.tip&&t.rows.some(r=>r.dim===weakest?.dim))?.tip
 const summary=[
  '有效证据覆盖 '+covered.length+' / '+metrics.length+' 个维度，占总权重 '+coverage+'%。',
  strongest&&s.seconds?'最高维度为「'+strongest.dim+'」，均分 '+strongest.mean+'。':'',
  advice?'建议复核「'+weakest.dim+'」相关回答。'+advice:'',
  missing.length?'尚需补充证据的维度有 '+missing.join('、')+'。':'',
  s.early?'提前结束，仅统计已提交回答。':'',
  !s.seconds?'有效时长为零，不计算总分。':''
 ].filter(Boolean).join(' ')
 $('left').insertAdjacentHTML('afterbegin','<h2>'+doc+'面试摘要</h2><div class="box">'+esc(summary)+'</div>'+(s.review?'<div class="box"><b>材料原文</b><blockquote>'+esc(s.review.source)+'</blockquote>核实重点 · '+esc(s.review.focus)+'</div>':'')+'<hr>')
 const cost=spent(),external=s.ledger?.some(e=>e.remote)??config.remote
 const unpriced=config.usageOnly||s.ledger?.some(e=>e.remote&&(!e.rates?.every(x=>x>0)||!e.usage))
 $('right').innerHTML='<h2>'+sliders+'维度得分</h2>'+list+'<p>各维度取已核验原文的轮次均分，再按有效权重加权。缺证维度不计入，时长为零不出总分。引用匹配不代表事实已核实。</p><hr><b>用量与费用</b><p>'+esc(config.model)+' · 模型请求 '+s.calls+' 次<br>本地转写 '+s.voice+' 次 · 输入 / 输出 Token '+s.tokens.join(' / ')+'<br>'+(external?!unpriced?'估算 ¥'+cost.toFixed(5):'金额以平台账单为准':'本地运行 · 文本模型 API 费 ¥0，不含算力')+' · 用量未知 '+s.unknown+' 次</p><div class="actions"><button id="json">导出 JSON</button><button class="primary" id="print">打印 / 存为 PDF</button></div>'
 on('print',()=>window.print());on('json',()=>{let a=document.createElement('a');a.download='面试分析报告.json';a.href=URL.createObjectURL(new Blob([JSON.stringify({...s,material:undefined,draft:undefined,score,summary,metrics,coverage,estimatedCny:unpriced?null:cost,config},null,2)],{type:'application/json'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)})
}
on('clear',async()=>{if(!busy&&confirm('清除本浏览器中的本场面试及报告？')){camera?.stop();duplex?.stop();releaseReplay();if(s.turns.some(t=>t.audio))try{await clips('clear')}catch{return note('录音删除失败，请检查浏览器存储权限。')}localStorage.removeItem('tingxu');location.reload()}})
document.addEventListener('visibilitychange',()=>{if(document.hidden&&mic)mic.stop()})
fetch('/config').then(r=>r.json()).then(c=>{config=c;$('status').textContent=(c.remote?'云端 ':'本地 ')+c.model;render()}).catch(()=>note('服务连接失败，请刷新重试。'))


