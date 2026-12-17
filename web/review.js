const defaults={minutes:30,calls:25,follow:2,heavy:3,yuan:1,threshold:15,dual:false,audio:false}
function optionsPanel(){
 s.limits??={...defaults}
 const fields=[['minutes','答题分钟',1,120],['calls','请求上限',1,80],['follow','补充追问',0,4],['heavy','复评上限',0,12],['yuan','文本预算 ¥',0,1000],['threshold','争议分差',1,100]].filter(([k])=>k!=='yuan'||!config.usageOnly)
 $('adaptive').parentNode.insertAdjacentHTML('beforebegin',`<details class="policy"><summary>自适应设置 · 预算、复评与录音</summary>
 <div class="limits">${fields.map(([k,title,min,max])=>`<label>${title}<input type="number" id="limit-${k}" min="${min}" max="${max}" step="${k==='yuan'?.01:1}" value="${s.limits[k]}"></label>`).join('')}</div>
 <p>${config.usageOnly?"按请求次数和 Token 统计，金额以平台账单为准，不设金额上限。":"云端按配置单价预估，语音另计。"}超限时结束并保留已提交回答。</p>

 <small>按需对关键题和证据薄弱的回答复评，模型较大，可能增加等待时间。</small>
 <label><input type="checkbox" id="audioConsent"> 已获授权，同意在本机保存本场回答录音供回放</label>
 <small>清空会话将删除录音。音频不嵌入 PDF 或 JSON。</small></details>`)
 for(const [k,,min,max] of fields){
 const el=$('limit-'+k)
 el.onchange=()=>{s.limits[k]=Math.min(max,Math.max(min,k==='yuan'?Math.round(+el.value*100)/100:Math.floor(+el.value)));el.value=s.limits[k];save()}
 }
 $('right').insertAdjacentHTML('beforeend',`<section class="judges"><h2>本场模型</h2>
 <label for="mainChoice">主评 · 出题、评分与争议复核</label><select id="mainChoice"></select>
 <label for="reviewChoice">复评 · 仅自适应面试</label><select id="reviewChoice"></select>
 <label><input type="checkbox" id="dual"> 启用独立复评</label><p id="destinations"></p></section>`)
 for(const key of ['mainChoice','reviewChoice']){
 const field=$(key)
 for(const choice of config.choices){
 const name=choice.model==='qwen3:4b'?'本地 Qwen3 · 4B':choice.model==='qwen3:14b'?'本地 Qwen3 · 14B':choice.model
 field.add(new Option(name,choice.id))
 }
 field.value=key==='mainChoice'?s.mainSlot:s.reviewSlot
 field.onchange=()=>{
 const main=key==='mainChoice',previous=main?s.mainSlot:s.reviewSlot
 if(main){s.mainSlot=field.value;if(s.reviewSlot===field.value)s.reviewSlot=previous}
 else{s.reviewSlot=field.value;if(s.mainSlot===field.value)s.mainSlot=previous;s.limits.dual=true}
 syncModels()
 $('mainChoice').value=s.mainSlot;$('reviewChoice').value=s.reviewSlot
 $('dual').checked=s.limits.dual
 destinations();save()
 }
 }
 $('reviewChoice').disabled=config.choices.length<2
 $('dual').disabled=!config.reviewModel||(config.sameModel??config.reviewModel===config.model)
 $('dual').checked=s.limits.dual=s.limits.dual&&!$('dual').disabled
 $('dual').onchange=()=>{s.limits.dual=$('dual').checked;destinations();save()}
 destinations()
 s.limits.audio=false
 $('audioConsent').onchange=()=>{s.limits.audio=$('audioConsent').checked}
}
function spent(){
 if(!s.ledger?.length)return s.tokens.reduce((n,v,i)=>n+v*config.rates[i],0)/1e6
 return s.ledger.reduce((cost,e)=>cost+(e.usage||[]).reduce((sum,v,i)=>sum+v*(e.rates||config.rates)[i],0)/1e6,0)
}
function blocked(secondary=false){
 const rates=secondary?config.reviewRates:config.rates
 const l=s.limits
 if(s.seconds>=l.minutes*60)return '答题时间已用完'
 if(s.calls>=l.calls)return '模型请求次数已用完'
 if(config.usageOnly)return ""
 if(secondary?config.reviewRemote:config.remote){
 if(!rates.every(x=>x>0)||s.unknown)return '缺少单价或用量，暂停云端请求'
 const reserve=(50000*rates[0]+850*rates[1])/1e6
 if(spent()+reserve>l.yuan)return '文本预算不足以预留下一次调用'
 }
 return ''
}
async function requestTurn(body,judge='primary'){
 let entry={rates:judge==='secondary'?config.reviewRates:config.rates,remote:judge==='secondary'?config.reviewRemote:config.remote,protocol:judge==='secondary'?config.reviewProtocol:config.protocol,roundType:body.tailor?'定制出题':body.answer?'答题':'规划',judge,model:judge==='secondary'?config.reviewModel:config.model,round:body.answer||body.tailor?s.turns.length+1:0,usage:null,ok:false}
 s.calls++;s.unknown++;(s.ledger??=[]).push(entry);save()
 const secondary=judge==='secondary'
 const failover=secondary?config.backup:config.mainBackup
 const allowed=!body.adaptive||(s.calls<s.limits.calls&&(!secondary||s.ledger.filter(e=>e.judge==='secondary').length<s.limits.heavy))
 const r=await fetch('/turn',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(95000),body:JSON.stringify({...body,judge,main_slot:s.mainSlot,review_slot:s.reviewSlot,allow_backup:!!failover&&allowed})})
 if(!r.ok)throw Error()
 const result=await r.json()
 if(result.backupUsed){
 entry.failedOver=true
 entry={...entry,backup:true,failedOver:false,rates:[0,0]}
 s.ledger.push(entry);s.calls++;s.unknown++
 }
 entry.ok=result.ok
 if(result.usage?.length===2&&result.usage.every(Number.isFinite)){
 entry.usage=result.usage;s.tokens=s.tokens.map((n,i)=>n+result.usage[i]);s.unknown--
 }
 save()
 return result
}
async function review(j,body){
 const l=s.limits
 if(!l.dual||!j.ok||!j.rows.length)return
 const audit=j.audit={primary:j.rows,secondary:[],conflicts:[],status:'按策略使用主评分'}
 const heavy=(s.ledger||[]).filter(x=>x.judge==='secondary').length
 if(heavy>=l.heavy||blocked(true)||s.calls+1>=l.calls){audit.status='剩余预算或复评次数不足';return}
 if(!['claim','fault','transfer'].includes(s.node.kind)&&j.rows.every(r=>r.score>=60))return
 try{
 note('正在进行独立复评…')
 const second=await requestTurn(body,'secondary')
 if(!second.ok||!second.rows.length)throw Error()
 audit.secondary=second.rows
 const merged=[]
 for(const a of j.rows){
 const b=second.rows.find(x=>x.dim===a.dim)
 if(!b){merged.push(a);continue}
 if(Math.abs(a.score-b.score)>=l.threshold)audit.conflicts.push({a,b})
 else merged.push({...a,score:(a.score+b.score)/2,reason:'双评均分 · '+a.reason})
 }
 audit.status='共同维度取均值，单方证据保留主评'
 if(audit.conflicts.length){
 audit.status='争议未决，争议项暂不计分'
 j.rows=merged
 if(!blocked()&&s.calls+1<l.calls){
 note('分差达到阈值，正在核对争议证据…')
 const dims=audit.conflicts.map(c=>c.a.dim)
 const result=await requestTurn({...body,dims,weights:[],conflict:JSON.stringify(audit.conflicts).slice(0,1800)},'resolve')
 audit.resolved=result.rows.filter(x=>dims.includes(x.dim))
 merged.push(...audit.resolved)
 audit.status=audit.resolved.length===dims.length?'主模型已按原文复核争议':'未解决的争议暂不计分'
 }
 }
 j.rows=merged
 }catch{audit.status=audit.conflicts.length?'复核失败，争议项暂不计分':'复评不可用，保留主评'}
}
function budgetEnd(reason){
 s.early=true;s.stopReason=reason;s.page=2;s.node=null;s.question=''
 window.speechSynthesis?.cancel();render();note(reason)
}
function timeline(){
 const left=$('left'),right=$('right')
 left.insertAdjacentHTML('afterbegin','<h2>面试时间轴</h2><p>相对首题出现的提交时间，含模型等待。答题预算仅计前台作答。</p><div class="trail">'+s.turns.map((t,i)=>'<button data-jump="'+i+'">'+Math.floor(t.at/60)+':'+String(t.at%60).padStart(2,'0')+' · '+esc(t.label)+'</button>').join('')+'</div><hr>')
 const cards=[...left.querySelectorAll(':scope > .box')].slice(-s.turns.length)
 s.turns.forEach((t,i)=>{
 const card=cards[i],audit=t.audit
 card.id='round-'+i
 card.insertAdjacentHTML('afterbegin','<small>第 '+(i+1)+' 轮 · '+esc(t.label)+' · '+Math.floor(t.at/60)+':'+String(t.at%60).padStart(2,'0')+'</small><br>')
 const rows=rs=>(rs||[]).map(r=>'<p>'+esc(r.dim)+' · '+r.score+' 分<br>“'+esc(r.quote)+'” · '+esc(r.reason)+'</p>').join('')
 if(audit)card.insertAdjacentHTML('beforeend','<details><summary>'+esc(audit.status)+'</summary>主评'+rows(audit.primary)+'复评'+rows(audit.secondary)+'争议复核'+rows(audit.resolved)+'</details>')
 if(t.audio)loadReplay(card,t.audio)
 if(t.audioError)card.insertAdjacentHTML('beforeend','<p>录音未能保存。</p>')
 card.insertAdjacentHTML('beforeend','<button class="text adjust">人工复核</button>'+(t.edits||[]).map(e=>'<p>人工修正 · '+esc(e.dim)+' '+e.before+' → '+e.after+' · '+esc(e.reason)+'</p>').join(''))
 card.querySelector('.adjust').onclick=async()=>{
 const dim=prompt('输入需要复核的维度：'+s.dims.map(x=>x[0]).join('、'))
 if(!s.dims.some(x=>x[0]===dim))return
 const old=t.rows.find(r=>r.dim===dim)
 const quote=old?.quote||prompt('粘贴回答原文作为依据（至少四字）')
 if(!quote||quote.trim().length<4||!t.a.includes(quote))return note('需要可核验的回答原文。')
 const score=prompt('修正为多少分（0–100）？',old?.score??'')
 if(!score?.trim()||!Number.isInteger(+score)||+score<0||+score>100)return
 const reason=prompt('请填写修正依据')?.trim()
 if(!reason)return
 if(reportId){
 try{await api('/reports/'+reportId+'/correct',{index:i,dim,quote,score:+score,reason});location.reload()}
 catch(e){note(e.message)}
 return
 }
 ;(t.edits??=[]).push({dim,before:old?.score??'未评分',after:+score,reason,original:old})
 t.rows=t.rows.filter(r=>r.dim!==dim).concat({dim,quote,score:+score,reason:'人工复核 · '+reason})
 s.graph=evidence();render()
 }
 })
 right.querySelectorAll(':scope > .box.line').forEach((el,i)=>{
 const dim=s.dims[i][0]
 const hits=s.turns.flatMap((t,k)=>t.rows.some(r=>r.dim===dim)?['<button class="text" data-jump="'+k+'">第 '+(k+1)+' 轮</button>']:[])
 if(hits.length)el.insertAdjacentHTML('afterend',hits.join(''))
 })
 document.querySelectorAll('[data-jump]').forEach(btn=>btn.onclick=()=>{
 const card=cards[+btn.dataset.jump];card.scrollIntoView({block:'center'});card.animate([{background:'#cad9ff'},{background:'#f4f7fc'}],900)
 })
}
function reviewUI(){
 if(!s.page)return optionsPanel()
 if(s.page===2&&s.rubricHistory?.length){
 const summary=dims=>dims.map(([name,w])=>esc(name)+' '+w).join(' · ')
 $('right').insertAdjacentHTML('afterbegin','<section class="box" id="rubricHistory"><b>评分参数调整记录</b><p>初始 · '+summary(s.rubricHistory[0].before)+'</p>'+s.rubricHistory.map(e=>'<p>第 '+e.round+' 轮起 · '+summary(e.after)+'</p>').join('')+'<small>按最终权重汇总，历史轮次保留当时的证据和分数。</small></section>')
 }
 if(s.page===2)$('right').insertAdjacentHTML('afterbegin','<p>主评 · '+esc(config.model)+'<br>复评 · '+esc(s.adaptive&&s.limits.dual?config.reviewModel:'未启用')+'</p>')
 if(!s.adaptive)return
 const l=s.limits
 $('right').insertAdjacentHTML('afterbegin','<div class="budget"><b>'+s.calls+' / '+l.calls+' 次请求</b> · '+clock()+' / '+l.minutes+' 分钟<br>复评 '+(s.ledger||[]).filter(e=>e.judge==='secondary').length+' / '+l.heavy+' 次 · '+(config.usageOnly?'金额以平台账单为准':'文本 ¥'+spent().toFixed(4)+' / '+l.yuan)+'<br>'+esc(s.stopReason||'')+'</div>')
 if(s.page===2){
 timeline()
 $('right').insertAdjacentHTML('beforeend','<details><summary>逐次模型调用记录</summary>'+(s.ledger||[]).map(e=>'<p>'+esc(e.round?'第 '+e.round+' 轮':'面试规划')+' · '+esc(e.model)+(e.backup?'（备用线路）':e.failedOver?'（已切换备用）':'')+' · '+esc(e.roundType==='定制出题'?'定制出题':({primary:'主评',secondary:'独立复评',resolve:'争议复核'})[e.judge])+' · '+esc(e.usage?.join(' / ')||'用量未知')+(e.ok?'':' · 未完成')+'</p>').join('')+'</details>')
}
}

function syncModels(){
 const choices=config.choices
 const main=choices.find(x=>x.id===s.mainSlot)||choices[0]
 if(!main)return
 const other=choices.find(x=>x.id===s.reviewSlot&&x.id!==main.id)||choices.find(x=>x.id!==main.id)
 s.mainSlot=main.id;s.reviewSlot=other?.id
 Object.assign(config,{model:main.model,protocol:main.protocol,rates:main.rates,remote:main.remote,mainBackup:main.backup,
 reviewModel:other?.model||'',reviewProtocol:other?.protocol,reviewRates:other?.rates,reviewRemote:other?.remote,backup:other?.backup,sameModel:!other})
 $('status').textContent=(main.remote?'云端 ':'本地 ')+main.model
}
function destinations(){
 const desc=key=>{
 const c=config.choices.find(x=>x.id===key)
 if(!c?.remote)return '本地 Ollama'
 if(c.backup)return 'HzAPI（故障时转至 Codex789）'
 return c.model==='sensenova-6.8-flash'?'商汤':c.model
 }
 $('destinations').textContent='主评使用'+desc(s.mainSlot)+'。'+(s.limits.dual?'自适应复评使用'+desc(s.reviewSlot)+'。':'复评已关闭。')+
 ((config.remote||s.limits.dual&&config.reviewRemote)?'材料与回答会发送到相应服务，请使用脱敏材料。费用以平台账单为准。':'文本分析仅在本机运行。')+
 ([s.mainSlot,s.limits.dual&&s.reviewSlot].includes('local-14b')?' 14B 内存占用较大。':'')
}
