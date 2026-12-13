// Isolated design probe only. Not used by either production publisher.
// `child` is an already-created owned child (or a fake in tests).
export function observeOwnedChild(child,{timeoutMs=300000,closeGraceMs=5000,maxOutput=32768,externalAction=false,maySpawnDescendants=true}={}){
 if(!Number.isInteger(timeoutMs)||timeoutMs<1||!Number.isInteger(closeGraceMs)||closeGraceMs<1||!Number.isInteger(maxOutput)||maxOutput<1)throw Error('PROBE_BUDGET_INVALID')
 return new Promise(resolve=>{
  let done=false,reason,exited=false,killSent=false,outputBytes=0,deadline,grace
  const decision=(cleanupUncertain,closeObserved,code=null,signal=null)=>{
   const outcome=reason??(code===0?null:'child-failed'),spawnFailed=reason==='spawn-failed'
   const externalUncertain=externalAction&&!!outcome&&!spawnFailed,descendantsUncertain=maySpawnDescendants&&!!outcome&&!spawnFailed
   const retain=cleanupUncertain||externalUncertain||descendantsUncertain
   return {ok:!outcome&&closeObserved,reason:outcome,closeObserved,cleanupUncertain,externalUncertain,descendantsUncertain,retainLock:retain,retainStage:retain,allowRollback:!retain,killSent,outputBytes,exitCode:code,exitSignal:signal}
  }
  const finish=value=>{if(done)return;done=true;clearTimeout(deadline);clearTimeout(grace);resolve(value)}
  const abort=why=>{
   if(done||reason)return
   reason=why;clearTimeout(deadline)
   // An exit event means this numeric PID must never be signalled again.
   if(child.pid&&!exited)try{killSent=child.kill('SIGKILL')===true}catch{}
   grace=setTimeout(()=>finish(decision(true,false)),closeGraceMs)
  }
  const data=chunk=>{if(done)return;outputBytes+=Buffer.byteLength(chunk);if(outputBytes>maxOutput)abort('output-limit')}
  child.stdout?.on('data',data);child.stderr?.on('data',data)
  child.once('exit',()=>{exited=true})
  child.once('error',()=>{
   if(done)return
   // With no PID, Node reports spawn failure before creating a process.
   if(!child.pid){reason='spawn-failed';finish(decision(false,false));return}
   abort('child-error')
  })
  child.once('close',(code,signal)=>finish(decision(false,true,code,signal)))
  deadline=setTimeout(()=>abort('timeout'),timeoutMs)
 })
}

/** Advisory test model only: caller must provide independently verified facts. */
export function failureDisposition(observation,{ownerConfirmed=false,receiptPersisted=false}={}){
 if(observation.ok)throw Error('PROBE_FAILURE_REQUIRED')
 const retain=observation.retainLock||!ownerConfirmed||!receiptPersisted
 return {receiptMustStateFailure:true,retainLock:retain,retainStage:retain,allowRollback:!retain,reason:observation.reason}
}
