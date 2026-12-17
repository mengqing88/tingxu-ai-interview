function modelButton(){
 $('models')?.remove()
 if(!config.admin||s.page!==0)return
 $('left').querySelector('.line').insertAdjacentHTML('afterend','<button class="text" id="models">模型接入设置 ↗</button>')
 on('models',async()=>{
 const modal=document.createElement('dialog')
 modal.className='models'
 document.body.append(modal)
 modal.onclose=()=>modal.remove()
 modal.innerHTML=`<div class="line"><h2>模型接入设置</h2><button id="dismiss">关闭</button></div>
 <p>仅供本机自部署管理。设置作用于此实例的所有面试，请在开始前完成配置。</p>
 <label>用途<select id="purpose"><option value="primary">主评与争议复核</option><option value="secondary">独立复评</option></select></label>
 <form id="connection" autocomplete="off">
 <label>协议<select id="protocol"><option value="openai">OpenAI 兼容 · Chat Completions</option><option value="claude">Claude · Messages</option><option value="gemini">Gemini · generateContent</option><option value="ollama">Ollama · Generate</option></select></label>
 <label>Base URL<input type="url" required id="endpoint"></label>
 <small>可填写版本根地址或完整接口。Docker 访问宿主机请用 host.docker.internal。</small>
 <label>模型名<input required id="modelName"></label>
 <label>API Key<input type="password" autocomplete="new-password" id="secret"></label>
 <div class="box">密钥保存在本机后端的配置文件中，调用时会发送到你填写的模型服务。请只填写可信地址，并保护本机文件。简历和回答也会发送给所选服务。</div>
 <label><input type="checkbox" id="reuse">沿用此地址已保存的密钥</label>
 <label><input type="checkbox" id="jsonMode">请求 JSON 模式（OpenAI 兼容或 Gemini）</label>
 <div class="line"><label>输入 ¥/百万 Token<input id="priceIn" type="number" step="any" min="0" required></label><label>输出 ¥/百万 Token<input id="priceOut" type="number" step="any" min="0" required></label></div>
 <p>外部接口用于自适应面试时需填写单价。测试会向指定服务发送一次简单请求，可能产生费用。</p>
 <div class="actions"><button id="resetModel" type="button">恢复默认</button><button id="probe" type="button">测试连接</button><button class="primary" id="saveModel">保存</button></div>
 </form><p id="result" role="status"></p>`
 modal.showModal()
 on('dismiss',()=>modal.close())
 const examples={openai:'https://api.openai.com/v1',claude:'https://api.anthropic.com/v1',gemini:'https://generativelanguage.googleapis.com/v1beta',ollama:'http://host.docker.internal:11434'}
 let list={}
 const form=$('connection')
 function reuse(){
 const old=list[$('purpose').value]
 const allowed=old?.hasKey&&old.protocol===$('protocol').value&&old.url===$('endpoint').value.trim().replace(/\/+$/,'')
 $('reuse').disabled=!allowed
 if(!allowed)$('reuse').checked=false
 $('secret').disabled=$('reuse').checked
 }
 function load(){
 const old=list[$('purpose').value]
 $('protocol').value=old?.protocol||'openai'
 $('endpoint').value=old?.url||''
 $('endpoint').placeholder=examples[$('protocol').value]
 $('modelName').value=old?.model||''
 $('secret').value=''
 $('reuse').checked=!!old?.hasKey
 $('jsonMode').checked=old?.json_mode??true
 $('priceIn').value=old?.rates[0]||0
 $('priceOut').value=old?.rates[1]||0
 $('result').textContent=old?'使用已保存的配置。':'使用默认配置。填写并保存后生效。'
 reuse()
 }
 $('purpose').onchange=load
 $('protocol').onchange=()=>{$('endpoint').value='';$('endpoint').placeholder=examples[$('protocol').value];$('secret').value='';reuse()}
 $('endpoint').oninput=()=>{$('secret').value='';reuse()}
 $('reuse').onchange=reuse
 async function request(action){
 if(action&&action!=='reset'&&!form.reportValidity())return
 const data={action,role:$('purpose').value,reuse:$('reuse').checked,settings:{
 protocol:$('protocol').value,url:$('endpoint').value.trim(),model:$('modelName').value.trim(),key:$('secret').value,
 rates:[+$('priceIn').value,+$('priceOut').value],json_mode:$('jsonMode').checked}}
 form.inert=true;$('purpose').disabled=true;$('result').textContent='处理中…'
 try{
 const response=await fetch('/settings/models',{method:action?'POST':'GET',headers:{'Content-Type':'application/json','X-Tingxu-Settings':'1'},body:action?JSON.stringify(data):undefined,cache:'no-store'})
 const result=await response.json()
 if(!modal.open)return
 if(!response.ok){$('result').textContent=result.detail||'请求失败';return}
 if(action==='test'){$('result').textContent='连接正常，已收到 JSON 响应。';return}
 list=result;load()
 if(action){
 config=await (await fetch('/config',{cache:'no-store'})).json()
 $('status').textContent=(config.remote?'外部 ':'本地 ')+config.model
 render()
 if(modal.open)$('result').textContent=action==='save'?'配置已保存。':'已恢复默认配置。'
 }
 }catch{if(modal.open)$('result').textContent='服务不可用，请检查本机配置。'}
 finally{if(modal.open){form.inert=false;$('purpose').disabled=false}}
 }
 form.onsubmit=e=>{e.preventDefault();request('save')}
 on('probe',()=>request('test'))
 on('resetModel',()=>{if(confirm('删除此用途的网页配置，恢复环境变量或本地默认值？'))request('reset')})
 await request()
 })
}
