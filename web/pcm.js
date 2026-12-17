class PCM extends AudioWorkletProcessor{
 constructor(){super();this.buf=new Int16Array(3200);this.i=0
 this.port.onmessage=()=>{
 this.closed=true
 if(this.i)this.port.postMessage(this.buf.slice(0,this.i))
 this.port.postMessage(new Int16Array(0))
 }
 }
 process(inputs){
 if(this.closed)return false
 for(let v of inputs[0][0]||[]){
 this.buf[this.i++]=Math.max(-1,Math.min(1,v))*32767
 if(this.i===3200){this.port.postMessage(this.buf);this.i=0}
 }
 return true
 }
}
registerProcessor("pcm",PCM)
