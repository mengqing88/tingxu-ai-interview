const lesson='幂等处理让同一请求多次执行仍只产生一次预期业务结果。为每次业务操作生成唯一请求键，使用原子写入登记键和状态。重复请求遇到执行中状态时等待或查询，完成后复用原结果。去重记录至少保留到可能重试的窗口结束。'
function evidence(){
 return s.dims.map(([dim,w])=>{
 const links=s.turns.flatMap((t,i)=>t.rows.filter(r=>r.dim===dim).map(r=>({round:i+1,quote:r.quote})))
 const coverage=Math.min(1,links.length/2)
 const relevant=s.role.includes(dim)||(/开发|工程|研发|技术/i.test(s.role)&&/技术|验证|分析|工程/.test(dim))
 const relevance=relevant?1:.8
 return {dim,w,links,coverage,relevance,priority:+(w*(1-coverage)*relevance).toFixed(2)}
 }).sort((a,b)=>b.priority-a.priority)
}
function shortlist(j){
 const parts=s.material.split(/[。\n；]/).map(x=>x.trim()).filter(x=>x.length>=6&&/负责|实现|搭建|设计|开发|优化|提升|降低|%|部署|完成/.test(x)&&!/@|电话|手机|姓名/.test(x)).map(x=>x.slice(0,110))
 const result=[]
 for(const x of [...(j.claims||[]),...parts]){
 if(!result.some(y=>x.includes(y)||y.includes(x)))result.push(x)
 if(result.length===3)break
 }
 return result
}
function planNext(){
 const turns=s.turns,last=turns.at(-1),has=k=>turns.some(t=>t.kind===k)
 const target=evidence()[0]
 const next=(kind,label,q,extra={})=>({kind,label,q,...extra})
 const claim=s.claims.find(x=>!turns.some(t=>t.claim===x))
 if(claim){
 const method=/[%％]|\d+\s*(倍|毫秒|秒|万)/.test(claim)?'请说明基线、样本量、指标口径，以及如何排除其他因素。':'你具体负责哪一步？请给出一个实现细节和可复核的结果。'
 return next('claim','声明核实','材料提到“'+claim+'”。'+method,{claim})
 }
 if(!turns.length)return next('project','项目经历','请选一个与岗位相关的项目，说明你亲自负责的环节、采用的技术和结果。')
 const gaps=turns.filter(t=>t.kind==='gap')
 if(!has('scale')&&gaps.length<s.limits.follow&&target.priority>0&&!gaps.some(t=>t.target.dim===target.dim)){
 const anchor=last.a.split(/[。！？]/)[0].slice(0,46)+(last.a.split(/[。！？]/)[0].length>46?'…':'')
 const prompt=/验证|结果/.test(target.dim)?'如何设置对照组、选择指标并验证结果？':/表达|沟通/.test(target.dim)?'请向非技术同事解释其中的取舍和风险。':/技术|工程/.test(target.dim)?'请说明核心实现，并比较一个被放弃的技术方案。':'请给出具体困难、你的行动和结果，补充这个维度的证据。'
 return next('gap','证据追问','你提到“'+anchor+'”。围绕「'+target.dim+'」，'+prompt,{target})
 }
 if(!has('scale')){
 const cost=/成本|费用|预算|单价/.test(last.a)
 return next('scale','条件变化','沿用刚才的方案。'+(cost?'预算再削减一半，服务质量不得下降。':'请求量突然增长十倍，机器数量不变。')+'你会先改哪一环？如何验证取舍？',{constraint:cost?'预算减半':'流量十倍'})
 }
 if(!has('fault')){
 const fault=/缓存|Redis/i.test(last.a)?'缓存集中失效，数据库负载突然升高':/并发|队列|异步/.test(last.a)?'消息重复投递，部分任务执行两次':'发布后错误率从 1% 升至 8%'
 return next('fault','故障演练','延续上一轮限制，'+fault+'。请按顺序说明止损、定位和恢复验证。',{constraint:fault})
 }
 if(!has('pre'))return next('pre','学习前测','网络超时后，用户再次提交同一笔订单。你会怎样避免重复创建？不了解也可以直接说明。')
 if(!has('post'))return next('post','学习与复述','阅读下方材料后，用自己的话解释为什么先查询再写入可能产生重复订单，以及如何改进。',{lesson})
 if(!has('transfer'))return next('transfer','知识迁移','把刚才的方法迁移到消息队列。两名消费者同时收到同一条发券消息时，如何保证只发一次？')
 if(!has('fix')){
 const feedback=/过期|保留|窗口|TTL/i.test(last.a)?'考虑进程在发券成功、更新记录前崩溃的情况':'去重记录只保留 1 小时，但队列在 24 小时内仍可能重试'
 return next('fix','反馈纠错',feedback+'。请修正刚才的方案，并给出一个验证修正有效的测试。',{feedback})
 }
 return null
}
function advance(j,first,answer){
 if(first){s.startedAt=Date.now();s.adaptive=true;s.claims=shortlist(j)}
 else s.turns.push({...s.node,settings:structuredClone(s.dims),a:answer,rows:j.rows||[],tip:j.tip,ok:j.ok,audit:j.audit,support:j.support||'',at:s.submittedAt??s.seconds})
 s.node=planNext();s.question=s.node?.q||'';s.page=s.node?1:2;s.draft='';s.graph=evidence();s.learning=compareLearning()
}
function compareLearning(){
 const checks=[['唯一标识',/唯一|请求键|业务编号|幂等键/],['并发控制',/原子|唯一约束|唯一索引|事务|锁/],['结果复用',/返回原|复用|查询原/],['重试窗口',/过期|保留|窗口|小时|TTL/i],['验证方案',/验证|测试|重放|模拟/]]
 return s.turns.filter(t=>['pre','post','transfer','fix'].includes(t.kind)).map(t=>({
  label:t.label,mentions:checks.flatMap(([name,pattern])=>{
   const quote=t.a.split(/[。；！？]/).find(x=>pattern.test(x))
   return quote?[{name,quote}]:[]
  })
 }))
}
function graphHTML(){
 return '<section class="graph"><h2>能力证据图谱</h2><p>每个维度以两轮原文为覆盖目标，缺口越大，越优先追问。</p>'+evidence().map(g=>'<details><summary>'+esc(g.dim)+' · '+g.links.length+' 轮 <meter min="0" max="1" value="'+g.coverage+'"></meter></summary><small>权重 '+g.w+' × 缺口 '+(1-g.coverage)+' × 岗位相关度 '+g.relevance+' = '+g.priority+'</small>'+g.links.map(l=>'<blockquote>第 '+l.round+' 轮 · '+esc(l.quote)+'</blockquote>').join('')+'</details>').join('')+'</section>'
}
function adaptiveUI(){
 if(s.page===0){
 $('start').textContent='快速面试'
 $('start').insertAdjacentHTML('afterend','<button class="primary" id="adaptive">自适应面试 →</button>')
 $('right').lastElementChild.innerHTML='<b>选择面试方式</b><br>快速 · 3 道主问题，最多 2 次追问<br>自适应 · 核实声明、补齐证据、场景演练和现场学习，约 7–13 轮'
 on('adaptive',()=>{if(!s.material.trim()||!s.role.trim())return note('请填写岗位并导入材料。');submit(false,true)})
 return
 }
 if(!s.adaptive)return
 if(s.page===1){
 const n=s.node
 document.querySelector('#intro small').innerHTML='第 '+(s.turns.length+1)+' 轮 · '+esc(n.label)+'　<span id="timer">'+clock()+'</span>'
 $('send').textContent=n.kind==='fix'?'提交并生成报告':'提交回答 →'
 $('right').querySelectorAll(':scope > .box').forEach(el=>el.remove())
 $('right').querySelector('p').insertAdjacentHTML('afterend','<div class="box">声明核实 → 证据追问 → 场景演练 → 现场学习<br><b>当前 · '+esc(n.label)+'</b></div>'+graphHTML())
 if(n.lesson)$('answer').insertAdjacentHTML('beforebegin','<div class="box lesson"><b>学习材料 · 幂等处理</b><p>'+esc(n.lesson)+'</p>建议阅读 2 分钟，可随时作答。</div>')
 if(n.target)$('left').insertAdjacentHTML('afterbegin','<p>本轮优先核实「'+esc(n.target.dim)+'」，追问优先值 '+n.target.priority+'。</p>')
 }else{
 const claims=s.claims.map(c=>{
 const t=s.turns.find(x=>x.claim===c)
 return '<div class="box">'+esc(c)+'<p>'+(t?.support?'有回答支持 · “'+esc(t.support)+'”':t?'证据不足，建议核实':'尚未询问')+'</p></div>'
 }).join('')
 const learning=s.turns.filter(t=>['pre','post','transfer','fix'].includes(t.kind))
 $('left').insertAdjacentHTML('afterbegin','<h2>声明核实</h2><p>仅比对回答与材料，不代表已核实项目真实性。</p>'+ (claims||'未提取到可核实声明')+'<hr>')
 $('right').insertAdjacentHTML('beforeend',graphHTML()+'<hr><h2>现场学习记录</h2><p>对照各轮原文中的技术要点。关键词命中仅表示提及，不等于掌握。</p>'+ (learning.map((t,i)=>'<div class="box"><b>'+esc(t.label)+'</b><p>'+esc(s.learning?.[i]?.mentions.map(x=>x.name).join(' · ')||'无匹配要点')+'</p><p>'+esc(t.a)+'</p>'+esc(t.tip)+'</div>').join('')||'<p>尚未进入学习环节。</p>'))
 }
}

