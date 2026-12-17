let samples=[],urls=[]
function rememberPCM(buffer){
 if(s.adaptive&&s.limits.audio&&buffer.byteLength&&samples.length<2700)samples.push(buffer.slice(0))
}
function clips(method,...args){
 return new Promise((resolve,reject)=>{
 const req=indexedDB.open('tingxu-replay',1)
 req.onupgradeneeded=()=>req.result.createObjectStore('clips')
 req.onerror=()=>reject(req.error)
 req.onsuccess=()=>{
 const db=req.result,tx=db.transaction('clips',method==='get'?'readonly':'readwrite')
 const action=tx.objectStore('clips')[method](...args)
 tx.oncomplete=()=>{db.close();resolve(action.result)}
 tx.onabort=()=>{db.close();reject(tx.error)}
 }
 })
}
async function archive(t){
 if(!samples.length)return
 const header=new ArrayBuffer(44),view=new DataView(header)
 const n=samples.reduce((a,c)=>a+c.byteLength,0)
 for(const [offset,word] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])Array.from(word).forEach((c,i)=>view.setUint8(offset+i,c.charCodeAt(0)))
 for(const [k,v] of [[4,36+n],[16,16],[24,16000],[28,32000],[40,n]])view.setUint32(k,v,true)
 for(const [k,v] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(k,v,true)
 const id=crypto.randomUUID()
 try{
 await clips('put',new Blob([header,...samples],{type:'audio/wav'}),id)
 t.audio=id
 }catch{t.audioError=true}
 samples=[]
}
async function loadReplay(card,id){
 try{
 const clip=await clips('get',id)
 if(!clip)throw Error()
 const player=document.createElement('audio')
 player.controls=true;player.src=URL.createObjectURL(clip);urls.push(player.src);card.append(player)
 }catch{card.insertAdjacentHTML('beforeend','<p>本机未找到录音。</p>')}
}
function releaseReplay(){urls.forEach(url=>URL.revokeObjectURL(url));urls=[]}
