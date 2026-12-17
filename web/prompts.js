const libraryKey=()=> 'tingxu.templates.v2.'+account.name
const builtins=[
 {id:'tech',name:'技术深挖',text:'围绕简历中实际使用的技术追问实现细节。先问设计取舍，再问失败边界、性能瓶颈和验证方法。避免背诵定义。评分时关注能否解释原理并给出可复现的证据，建议中指出最值得补做的实验。'},
 {id:'verify',name:'项目真实性验证',text:'重点核实个人贡献和量化结果。要求区分团队工作与本人工作，追问指标基线、统计口径、样本来源和复现实验。遇到不一致先澄清，证据不足标为待核实，不推断诚信。'},
 {id:'pressure',name:'压力面试',text:'采用专业、直接的语气，每次只提出一个挑战。逐步增加时间、预算或可用性约束，要求候选人给出优先级、止损动作与备选方案。仅根据回答中的取舍和验证依据评价，不评价情绪。'},
 {id:'agent',name:'AI Agent 开发实习生',text:'结合候选人的项目，重点考察 RAG 检索、Agent 工具调用和异常恢复。优先询问线上故障与评测设计。回答笼统时追问一个可复现的例子。不要出算法题。给出一条能立即实践的改进建议。'}
]
function templates(){
 try{return JSON.parse(localStorage.getItem(libraryKey())||'[]')}catch{return []}
}
function freezeRequirements(){
 const text=$('requirements').value.trim()
 const base=[...builtins,...templates()].find(x=>x.id===$('template').value)
 s.instructions=text?{text,name:base?base.name+(base.text.trim()===text?'':'（本场修改）'):'自定义要求'}:null
}
function promptPanel(){
 if(s.page){
 if(!s.instructions)return
 const info=s.instructions
 const count=s.turns.filter(t=>t.originalQuestion&&t.customized).length
 const record=s.page===2&&s.adaptive?'<p>已定制 '+count+' / '+s.turns.length+' 道已答问题。其余使用流程原题。</p>':''
 $('right').insertAdjacentHTML('beforeend','<section class="brief"><h2>本场面试要求</h2><b>'+esc(info.name)+'</b><p>'+esc(info.text)+'</p>'+record+'</section>')
 return
 }
 $('mat').insertAdjacentHTML('afterend',`<section class="brief">
 <div class="line"><h2>面试要求</h2><button class="text" id="blank">＋ 新建</button></div>
 <label for="template">提示词模板</label>
 <select id="template"></select>
 <textarea id="requirements" aria-label="自定义面试要求" maxlength="1500" placeholder="例如：重点问 RAG 召回率如何验证，追问故障恢复，不考算法。留空使用默认流程。"></textarea>
 <div class="line"><small id="promptSize"></small><div><button id="removePrompt" class="text" hidden>删除</button> <button id="updatePrompt" hidden>保存修改</button> <button id="copyPrompt">另存模板</button></div></div>
 <div id="nameBox" hidden><label for="promptName">模板名称</label><input id="promptName" maxlength="32" placeholder="输入模板名称"><div class="actions"><button id="cancelPrompt">取消</button><button id="savePrompt" class="primary">保存</button></div></div>
 <small id="promptMessage" role="status"></small>
 <p>正文自动用于本场，无需保存。模板保存在当前浏览器。要求会发送给所选模型并写入报告，请勿填写密钥。自适应模式每题最多增加一次定制请求，预算不足时使用原题。</p>
 </section>`)
 let custom=templates(),editing=false
 const menu=$('template'),area=$('requirements'),msg=$('promptMessage')
 function find(id){return [...builtins,...custom].find(t=>t.id===id)}
 function list(id){
 menu.replaceChildren(new Option('自定义 · 直接输入',''))
 for(const [group,items] of [['内置模板',builtins],['我的模板',custom]]){
 if(!items.length)continue
 const g=document.createElement('optgroup');g.label=group
 for(const t of items)g.append(new Option(t.name,t.id))
 menu.append(g)
 }
 menu.value=find(id)?id:''
 }
 function change(){
 const own=custom.some(x=>x.id===menu.value)
 $('updatePrompt').hidden=$('removePrompt').hidden=!own
 $('copyPrompt').disabled=$('updatePrompt').disabled=!area.value.trim()
 $('promptSize').textContent=area.value.length+' / 1500'
 s.promptDraft={id:menu.value,text:area.value};save()
 }
 function select(id){
 const prev=s.promptDraft
 if(prev?.text.trim()&&prev.text!==(find(prev.id)?.text||'')&&!confirm('切换将替换尚未存为模板的正文，继续吗？')){
 menu.value=prev.id;return
 }
 menu.value=id;area.value=find(id)?.text||'';$('nameBox').hidden=true;msg.textContent='';change()
 }
 function write(next){
 try{localStorage.setItem(libraryKey(),JSON.stringify(next));custom=next;return true}
 catch{msg.textContent='浏览器存储空间不足，模板未保存。';return false}
 }
 list(s.promptDraft?.id);area.value=s.promptDraft?.text||'';change()
 area.oninput=()=>{msg.textContent='';change()}
 menu.onchange=()=>select(menu.value)
 on('blank',()=>{select('');area.focus()})
 function name(edit){
 editing=edit;$('nameBox').hidden=false;$('promptName').value=edit?find(menu.value).name:'';$('promptName').focus()
 }
 on('copyPrompt',()=>name(false));on('updatePrompt',()=>name(true))
 on('cancelPrompt',()=>{$('nameBox').hidden=true})
 on('savePrompt',()=>{
 const title=$('promptName').value.trim()
 const id=editing?menu.value:crypto.randomUUID()
 if(!title||!area.value.trim()){msg.textContent='请填写模板名称和正文。';return}
 if([...custom,...builtins].some(t=>t.name===title&&t.id!==id)){msg.textContent='名称已存在，请换一个名称。';return}
 if(!write([...custom.filter(t=>t.id!==id),{id,name:title,text:area.value}]))return
 list(id);$('nameBox').hidden=true;change();msg.textContent='已保存到我的模板。'
 })
 on('removePrompt',()=>{
 if(!confirm('删除此模板？正文仍保留在本场。'))return
 if(!write(custom.filter(t=>t.id!==menu.value)))return
 list('');$('nameBox').hidden=true;change();msg.textContent='模板已删除。'
 })
}
async function tailorQuestion(body){
 const n=s.node
 n.originalQuestion=n.q
 n.customized=false
 const reserve=config.mainBackup?3:2
 if(s.calls+reserve>s.limits.calls||blocked()||
    (!config.usageOnly&&config.remote&&spent()+reserve*(50000*config.rates[0]+850*config.rates[1])/1e6>s.limits.yuan)){
 n.fallback='剩余预算优先用于评分';return
 }
 note('正在按面试要求定制「'+n.label+'」问题…')
 try{
 const history=s.turns.map(t=>t.q+' '+t.a).join('\n')+(n.lesson?' 教学材料：'+n.lesson:'')
 const boundary={claim:'”。',gap:'」，',scale:'。',fault:'。',pre:'。',post:'后，',transfer:'时，',fix:'。'}[n.kind]
 const end=['pre','fault','fix'].includes(n.kind)?n.q.indexOf('。'):boundary?n.q.lastIndexOf(boundary):-1
 const fixed=end<0?'':n.q.slice(0,end+boundary.length)
 const result=await requestTurn({...body,tailor:n.kind,claim:n.claim||'',fixed_context:fixed,question:n.q.slice(fixed.length),stage:0,answer:'',history:history.slice(-1800)})
 const q=fixed+result.question
 if(result.ok&&result.question&&q.length<=500&&!s.turns.some(t=>t.q===q)){
 n.q=s.question=q;n.customized=true
 }else n.fallback='定制问题无效，使用原题'
 }catch{n.fallback='定制请求失败，使用原题'}
}
