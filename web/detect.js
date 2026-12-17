let face,pose,previous,stage='runtime'
async function init(){
 const {FilesetResolver,FaceLandmarker,PoseLandmarker}=await import('/vision/vision_bundle.mjs')
 const files=await FilesetResolver.forVisionTasks('/vision/wasm')
 const options=name=>({runningMode:'VIDEO',baseOptions:{modelAssetPath:'/vision/'+name+'.task'}})
 stage='face'
 face=await FaceLandmarker.createFromOptions(files,{...options('face_landmarker'),numFaces:3,outputFacialTransformationMatrixes:true})
 stage='pose'
 pose=await PoseLandmarker.createFromOptions(files,options('pose_landmarker_lite'))
 postMessage({ready:true})
}
init().catch(()=>postMessage({error:stage}))
onmessage=({data:frame})=>{
 try{
 const now=performance.now(),f=face.detectForVideo(frame,now)
 const count=f.faceLandmarks.length,result={count}
 if(count===1){
 const matrix=f.facialTransformationMatrixes[0]?.data
 if(matrix)result.yaw=Math.abs(Math.atan2(matrix[8],matrix[10])*180/Math.PI)
 const points=f.faceLandmarks[0]
 const ratios=[[33,133,468],[362,263,473]].map(([a,b,i])=>
 (points[i].x-points[a].x)/(points[b].x-points[a].x))
 if(result.yaw<20&&ratios.every(v=>v>0&&v<1))result.iris=Math.abs((ratios[0]+ratios[1])/2-.5)
 const p=pose.detectForVideo(frame,now).landmarks[0]
 if(p&&p[11].visibility>.6&&p[12].visibility>.6){
 const dx=Math.abs(p[11].x-p[12].x)*frame.width,dy=Math.abs(p[11].y-p[12].y)*frame.height
 result.tilt=Math.atan2(dy,dx)*180/Math.PI
 if(previous&&now-previous.time<1500){
 const speed=[15,16].filter(i=>p[i].visibility>.6&&previous.p[i].visibility>.6)
 .map(i=>Math.hypot((p[i].x-previous.p[i].x)*frame.width,(p[i].y-previous.p[i].y)*frame.height)/Math.max(1,Math.hypot(dx,dy))*1000/(now-previous.time))
 if(speed.length)result.motion=Math.max(...speed)
 }
 previous={p,time:now}
 }else previous=null
 }else previous=null
 postMessage(result)
 }catch{postMessage({error:'inference'})}finally{frame.close()}
}
