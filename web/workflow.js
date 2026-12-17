async function runRound(first,answer,deep){
 const adaptive=deep||s.adaptive===true
 let stage=first?0:adaptive||s.resume?3:s.stage+1
 const body={adaptive,claim:s.node?.claim||"",role:s.role,material:s.material,dims:s.dims.map(x=>x[0]),weights:s.dims.map(x=>x[1]),question:s.question||'',answer,stage,follow:s.follow,history:s.turns.map(t=>t.q+' '+t.a).join('\n').slice(-1800)}
 if(adaptive&&s.node?.lesson)body.history=(body.history+' 教学材料：'+s.node.lesson).slice(-1800)
 body.requirements=s.instructions?.text||''
 let j=await requestTurn(body)
 if(s.resume){
 if(adaptive)await review(j,body)
 s.turns.push({...s.node,settings:structuredClone(s.dims),a:answer,rows:j.rows||[],tip:j.tip,ok:j.ok,audit:j.audit,at:s.submittedAt})
 Object.assign(s,s.resume)
 delete s.resume
 if(adaptive&&s.page===1&&blocked())budgetEnd(blocked())
 return j
 }
 if(adaptive){
 if(!first)await review(j,body)
 advance(j,first,answer)
 if(!first&&s.limits.audio)await archive(s.turns.at(-1))
 if(s.page===1&&blocked())return budgetEnd(blocked())
 if(s.page===1&&body.requirements)await tailorQuestion(body)
 }
 else{
 if(first)s.review=j.source?{source:j.source,focus:j.focus}:null
 if(!first)s.turns.push({settings:structuredClone(s.dims),q:s.question,a:answer,rows:j.rows,tip:j.tip,ok:j.ok})
 s.question=j.question;s.stage=j.follow?s.stage:stage;s.follow=j.follow;s.draft='';s.page=j.question?1:2
 s.degraded=!!j.question&&(!j.ok||j.preset)
 }
 return j
}
