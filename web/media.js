let camera=null,duplex=null
const controls={
 yaw:['头部左右偏转','°',30,10,60],
 hold:['持续偏转','秒',5,1,15],
 away:['未检测到人脸','秒',10,1,30],
 fps:['每秒采样','帧',5,1,10]
}
function mediaPanel(){
 const box=$('capture')
 if(s.page!==1){
 camera?.stop();duplex?.stop();box.hidden=true
 if(s.page===2){
 const v=s.vision
 let html='<hr><h2>视频观察</h2><p>仅记录画面变化，不参与评分。遮挡、光线、设备角度均可能影响结果。</p>'
 if(!v?.seconds)html+='<p>没有有效采样。</p>'
 else{
 const pct=(n,d)=>d?(100*n/d).toFixed(1)+'%':'样本不足'
 html+='<div class="box">有效采样 '+v.seconds.toFixed(1)+' 秒 · '+v.frames+' 帧<br>未检出人脸 '+v.absent.toFixed(1)+' 秒 · 多人画面 '+v.multi.toFixed(1)+' 秒<br>头部偏转占比 '+pct(v.turned,v.head)+' · 虹膜偏移占比 '+pct(v.offset,v.eyes)+'<br>最大肩线倾角 '+(v.shoulders?v.maxTilt.toFixed(1)+'°':'样本不足')+' · 手腕移动占比 '+pct(v.moved,v.wrist)+'</div>'
 html+='<p>各比例仅统计对应关键点有效的时段。虹膜偏移仅为位置估计，无法确定视线目标。</p>'
 html+=v.events.length?v.events.map(e=>'<p>第 '+esc(e.round)+' 轮 · '+esc(e.at)+' · '+esc(e.label)+'</p>').join(''):'<p>未触发持续事件。</p>'
 }
 if(v?.seconds)html+='<p>最近设置 · 偏转 '+esc(s.params.yaw)+'° / '+esc(s.params.hold)+' 秒 · 未检测到人脸 '+esc(s.params.away)+' 秒 · 每秒最多 '+esc(s.params.fps)+' 帧</p>'
 if(s.omniSessions)html+='<hr><b>Omni 语音用量</b><p>已连接 '+s.omniSessions+' 次 · 已回传 '+(s.omniTokens||0)+' Token。语音费用另计，以百炼账单为准。</p>'
 $('right').insertAdjacentHTML('beforeend',html)
 }
 return
 }
 $('left').insertAdjacentHTML('beforeend','<hr><div class="line"><b>Qwen-Omni 双向语音</b><button id="talk">开启对话</button></div><p id="talkInfo"></p>')
 $('talk').disabled=!config.omni
 $('talkInfo').textContent=config.omni?'开启后将问题和麦克风音频发送到百炼，停顿约 1.3 秒自动提交。可随时停止。':'未配置密钥或业务空间 ID，当前仅使用本地录音。'
 on('talk',()=>duplex?duplex.stop():startTalk())
 if(duplex)duplex.lock()
 box.hidden=false
 if(box.childElementCount){camera?.reset();return}
 s.params??={...Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v[2]])),multi:true}
 box.innerHTML=`<div class="line"><h2>摄像头观察</h2><button id="cam">开启摄像头</button></div>
 <p>可选 · 仅在浏览器分析，提交观察统计，不上传或保存画面，不参与能力评分。切换到后台自动关闭。</p>
 <details id="camHelp"><summary>Windows 摄像头打不开？试用 Edge 兼容模式</summary>
 <p>保持本地服务运行，双击项目根目录的 <code>camera-edge.cmd</code>。在新窗口开始面试，点击「开启摄像头」并允许访问。兼容窗口使用独立的浏览器配置，当前面试草稿不会自动带过去。</p></details>
 <div id="camGrid"><div class="preview"><video id="video" autoplay muted playsinline hidden></video><span id="camState" role="status">摄像头已关闭</span></div>
 <div>${Object.entries(controls).map(([k,[name,unit,,min,max]])=>`<label>${name}<input id="${k}" type="range" min="${min}" max="${max}" value="${s.params[k]}"><output>${s.params[k]}${unit}</output></label>`).join('')}
 <label><input type="checkbox" id="multi" ${s.params.multi?'checked':''}> 多人出现提醒</label></div></div><p id="event" role="status"></p>`
 for(const k of Object.keys(controls))$(k).oninput=e=>{
 s.params[k]=+e.target.value;e.target.nextElementSibling.value=s.params[k]+controls[k][1];camera?.reset();save()
 }
 $('multi').onchange=e=>{s.params.multi=e.target.checked;camera?.reset();save()}
 on('cam',()=>camera?camera.stop():startCamera())
}
function observe(v,f,dt,state,params){
 v.frames++;v.seconds+=dt
 const alerts=[]
 function check(key,condition,threshold,label){
 const before=state[key]||0
 state[key]=condition?before+dt:0
 if(before<threshold&&state[key]>=threshold)alerts.push(label)
 }
 if(!f.count)v.absent+=dt
 if(f.count>1)v.multi+=dt
 check('away',f.count===0,params.away,'未检出人脸持续 '+params.away+' 秒')
 check('multi',params.multi&&f.count>1,1,'检测到多人画面')
 check('yaw',f.yaw>=params.yaw,params.hold,'头部偏转达到 '+params.yaw+'° 持续 '+params.hold+' 秒')
 if(Number.isFinite(f.yaw)){v.head+=dt;if(f.yaw>=params.yaw)v.turned+=dt}
 if(Number.isFinite(f.iris)){v.eyes+=dt;if(f.iris>.12)v.offset+=dt}
 if(Number.isFinite(f.tilt)){v.shoulders+=dt;v.maxTilt=Math.max(v.maxTilt,f.tilt)}
 if(Number.isFinite(f.motion)){v.wrist+=dt;if(f.motion>.5)v.moved+=dt}
 return alerts
}
const cameraErrors={
 NotAllowedError:'摄像头授权未通过。请在浏览器网站权限和系统隐私设置中允许摄像头，再重试。',
 NotFoundError:'未找到摄像头。请连接或启用摄像头后重试。',
 NotReadableError:'无法读取摄像头。请关闭占用摄像头的应用，检查镜头开关后重试。',
 NotSupportedError:'当前浏览器不支持摄像头采集。请用独立的 Edge 或 Chrome 打开本页。',
 OverconstrainedError:'摄像头不支持所请求的画面参数，请更换设备后重试。',
 AbortError:'摄像头启动被中断，请重新连接设备后重试。',
 SecurityError:'当前浏览器已禁用摄像头，请检查安全设置。',
 runtime:'视觉运行库加载失败，请检查本地 vision 资源并刷新。',
 face:'人脸模型初始化失败，请检查 face_landmarker.task、WASM 文件及浏览器图形支持。',
 pose:'姿态模型初始化失败，请检查 pose_landmarker_lite.task、WASM 文件及浏览器图形支持。',
 inference:'画面分析失败，请重新开启摄像头或更换浏览器。'
}
async function startCamera(){
 let worker,stream,timer,watch,last=0,state={},active=true
 const video=$('video'),status=$('camState')
 function stop(msg='摄像头已关闭'){
 if(!active)return
 active=false;clearTimeout(timer);clearTimeout(watch);worker?.terminate()
 stream?.getTracks().forEach(t=>t.stop());video.srcObject=null;video.hidden=true
 status.textContent=msg;$('cam').textContent='开启摄像头';camera=null;save()
 }
 camera={stop,reset(){state={};last=0}}
 $('cam').textContent='关闭摄像头';status.textContent='等待摄像头授权…'
 const fail=message=>{
 if(!active)return
 if([cameraErrors.NotReadableError,cameraErrors.NotSupportedError].includes(message))$('camHelp').open=true
 stop(message+' 可继续答题。')
 }
 if(!window.isSecureContext)return fail('请使用 HTTPS 或本机 127.0.0.1 地址访问。')
 if(!navigator.mediaDevices?.getUserMedia)return fail(cameraErrors.NotSupportedError)
 let phase='capture'
 try{
 watch=setTimeout(()=>fail('等待摄像头超时，请检查授权弹窗及设备连接。'),45000)
 try{
 stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480},facingMode:'user'},audio:false})
 }catch(e){
 if(!active||!['NotReadableError','OverconstrainedError','AbortError'].includes(e.name))throw e
 status.textContent='正在用设备默认参数重试…'
 await new Promise(resolve=>setTimeout(resolve,500))
 if(!active)return
 stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false})
 }
 if(!active)return stream.getTracks().forEach(t=>t.stop())
 clearTimeout(watch)
 phase='play'
 stream.getVideoTracks()[0].onended=()=>stop('摄像头连接中断')
 video.srcObject=stream;video.hidden=false;status.textContent='正在加载本地模型…'
 watch=setTimeout(()=>fail('摄像头没有返回画面，请检查设备。'),10000)
 await video.play()
 if(!active)return
 clearTimeout(watch)
 phase='worker'
 watch=setTimeout(()=>fail('本地视觉模型加载超时，请刷新重试。'),30000)
 worker=new Worker('/detect.js')
 worker.onerror=()=>fail(cameraErrors.runtime)
 async function frame(){
 if(!active)return
 if(document.hidden)return stop()
 if(busy){state={};last=0;timer=setTimeout(frame,300);return}
 try{
 watch=setTimeout(()=>fail('画面分析超时，请重新开启摄像头。'),10000)
 const image=await createImageBitmap(video)
 if(active)worker.postMessage(image,[image]);else image.close()
 }catch{fail('无法读取视频帧，请更换浏览器重试。')}
 }
 worker.onmessage=({data:f})=>{
 if(!active)return
 clearTimeout(watch)
 if(f.error)return fail(cameraErrors[f.error]||cameraErrors.inference)
 if(f.ready)return frame()
 const now=performance.now()
 if(busy){last=0;state={};timer=setTimeout(frame,300);return}
 const dt=last?Math.min(1.5,(now-last)/1000):0
 last=now
 const v=s.vision??={frames:0,seconds:0,absent:0,multi:0,turned:0,head:0,eyes:0,offset:0,shoulders:0,maxTilt:0,wrist:0,moved:0,events:[]}
 const angle=a=>Number.isFinite(a)?Math.round(a)+'°':'—'
 status.textContent='人脸 '+f.count+' · 偏转 '+angle(f.yaw)+' · 肩线 '+angle(f.tilt)
 for(const label of observe(v,f,dt,state,s.params)){
 const at=clock()
 v.events.push({at,round:s.turns.length+1,label})
 $('event').textContent=at+'　'+label
 }
 timer=setTimeout(frame,1000/s.params.fps)
 }
 }catch(e){
 if(phase==='play')return fail('视频预览启动失败，请检查浏览器播放权限。')
 if(phase==='worker')return fail(cameraErrors.runtime)
 fail(cameraErrors[e.name]||'摄像头启动失败（'+e.name+'），请重试。')
 }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden){camera?.stop();duplex?.stop()}})
window.addEventListener('pagehide',()=>{camera?.stop();duplex?.stop()})

async function startTalk(){
 if(busy||mic||!config.omni)return
 if(s.draft.trim())return note('请先提交或清空已有回答。')
 let stream,ctx,node,ws,timeout,next=0,playing=new Set(),active=true
 const lock=()=>{
 $('talk').textContent='停止对话'
 $('answer').readOnly=$('record').disabled=$('read').disabled=$('send').disabled=$('end').disabled=true
 }
 const interrupt=()=>{for(const source of playing)source.stop();playing.clear();next=0}
 function stop(message='双向语音已停止，可校对文字或使用本地录音。'){
 if(!active)return
 active=false;clearTimeout(timeout);interrupt();ws?.close();node?.disconnect();ctx?.close()
 stream?.getTracks().forEach(t=>t.stop());duplex=null
 if(s.page===1){
 $('talk').textContent='开启对话'
 $('answer').readOnly=$('record').disabled=$('read').disabled=$('send').disabled=$('end').disabled=false
 note(message)
 }
 save()
 }
 const fail=()=>stop('云端语音不可用，已切回本地模式，请核对文字。')
 function connect(){
 if(!active)return
 if(s.page!==1)return stop()
 lock();note('正在连接百炼…');timeout=setTimeout(fail,25000)
 const socket=ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/omni')
 socket.binaryType='arraybuffer'
 socket.onopen=()=>socket.send(s.question)
 socket.onclose=()=>{if(socket===ws&&active)fail()}
 socket.onmessage=async({data})=>{
 if(!active||ws!==socket)return
 try{
 if(typeof data!=='string'){
 const pcm=new Int16Array(data),buf=ctx.createBuffer(1,pcm.length,24000)
 buf.getChannelData(0).set(Float32Array.from(pcm,x=>x/32768))
 const source=ctx.createBufferSource();source.buffer=buf;source.connect(ctx.destination)
 next=Math.max(ctx.currentTime,next);source.start(next);next+=buf.duration
 playing.add(source);source.onended=()=>playing.delete(source);return
 }
 const m=JSON.parse(data)
 if(m.type==='ready'){
 clearTimeout(timeout);timeout=setTimeout(fail,180000)
 s.omniSessions=(s.omniSessions||0)+1;save()
 node.port.onmessage=e=>{if(socket.readyState===1){rememberPCM(e.data.buffer);socket.send(e.data.buffer)}}
 note('双向语音已连接，回答时可打断朗读。')
 }else if(m.type==='interrupt'){interrupt();note('正在听取回答…')}
 else if(m.type==='usage'&&Number.isFinite(m.tokens))s.omniTokens=(s.omniTokens||0)+m.tokens
 else if(m.type==='error')fail()
 else if(m.type==='partial'||m.type==='final'){
 $('answer').value=s.draft=m.text.slice(0,3000);save()
 if(m.type==='final'){
 clearTimeout(timeout);interrupt();node.port.onmessage=null;ws=null;socket.close()
 if(!s.draft.trim()||m.text.length>3000)return stop('转写为空或超出字数限制，请人工核对。')
 const before=s.turns.length
 await submit(true)
 if(active&&before<s.turns.length)connect();else stop()
 }
 }
 }catch{fail()}
 }
 }
 duplex={stop,lock};lock();window.speechSynthesis?.cancel()
 try{
 ctx=new AudioContext({sampleRate:16000});await ctx.resume()
 stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}})
 if(!active)return stream.getTracks().forEach(t=>t.stop())
 await ctx.audioWorklet.addModule('/pcm.js')
 if(!active)return
 node=new AudioWorkletNode(ctx,'pcm');ctx.createMediaStreamSource(stream).connect(node);node.connect(ctx.destination)
 connect()
 }catch{fail()}
}
