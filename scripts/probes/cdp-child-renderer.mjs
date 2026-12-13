// Probe-only adapter. It never treats an IPC reply as process cleanup.
const allowedXML=new Set(['c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3','0c25618c6a9494100c838f9ffa13de9ff26c53eef1d65ba89c49161ce4a6ce97'])
const technicalSHA='7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980'
const error=code=>Object.assign(Error(code),{code})
const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
export function fixedCDPChildSpawnOptions(env){return {execArgv:[],serialization:'advanced',silent:true,env:{...env,FLYMIND_CDP_RENDER_CHILD:'1'}}}
export function describeProbeExportFailure(code,evidence,outcomes){
 if(code==='HEAVY_WORK_MEMORY_LOW'&&evidence?.stages?.svgFonts==='failed'&&evidence.stages.svgFontsError===code)return {stage:'child-svg-fonts',basis:'observed-child'}
 if(code==='HEAVY_WORK_MEMORY_LOW'&&Array.isArray(outcomes)&&outcomes.some(item=>item?.phase==='parent-svg-fonts-failed'&&item.code===code))return {stage:'parent-svg-fonts',basis:'observed-renderer-outcome'}
 if(code==='HEAVY_WORK_MEMORY_LOW'&&Array.isArray(outcomes)&&outcomes.some(item=>item?.phase==='result-accepted'))return {stage:'after-render',basis:'observed-renderer-outcome'}
 return {stage:'unknown',basis:'insufficient-evidence'}
}
export function createCDPChildRenderer({spawnChild,verifyTree,sha256,packageSVG,transferSVGProof,onEvidence,onOutcome,cleanupMs=10000,technical=false,parentRestore=false,restoreModel}){
 if(typeof spawnChild!=='function'||typeof verifyTree!=='function'||typeof sha256!=='function'||typeof packageSVG!=='function'||typeof transferSVGProof!=='function'||parentRestore&&(!technical||typeof restoreModel!=='function')||!Number.isInteger(cleanupMs)||cleanupMs<1||cleanupMs>30000)throw error('CDP_PROBE_CONFIG')
 let active,poison,closed=false
 function renderTracked(project,options={}){
  const result=defer(),quiescence=defer();void result.promise.catch(()=>{});void quiescence.promise.catch(()=>{})
  try{
   if(poison)throw poison;if(closed)throw error('RENDERER_CLOSED');if(active)throw error('RENDERER_BUSY')
   const timeoutMs=options.timeoutMs??60000,serialized=JSON.stringify(project)
   if(typeof serialized!=='string'||Buffer.byteLength(serialized)>1024*1024)throw error('VIEWER_PROBE_UNSUPPORTED')
   const snapshot=parentRestore?JSON.parse(serialized):project,xml=snapshot?.rendering?.engine?.xml
   if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw error('INVALID_TIMEOUT')
   if(options.background!==undefined&&options.background!=='white'||options.scale!==undefined&&options.scale!==1||typeof xml!=='string'||Buffer.byteLength(xml)>5*1024*1024||(technical?Buffer.byteLength(xml)!==85521||sha256(xml)!==technicalSHA:!allowedXML.has(sha256(xml))))throw error('VIEWER_PROBE_UNSUPPORTED')
   if(options.signal?.aborted)throw error('ABORTED')
   const done=defer(),job={done:done.promise,cancel:undefined},controller=new AbortController(),deadline=Date.now()+timeoutMs;active=job
   let child,candidate,replyError,closedChild=false,cleanupTimer,requestTimer,settled=false
   const notify=(phase,code,details={})=>{try{onOutcome?.({phase,...(typeof code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(code)?{code}:{}),...details})}catch{/* diagnostics cannot affect the fence */}}
   const rejectResult=cause=>{if(!settled){settled=true;result.reject(cause)}}
   const cancel=reason=>{
    rejectResult(reason)
    if(!controller.signal.aborted)controller.abort(reason)
    try{if(child?.connected)child.send({type:'cancel'},()=>{})}catch{}
    cleanupTimer??=setTimeout(()=>{poison=error('VIEWER_CLEANUP_UNCERTAIN');notify('cleanup-uncertain',poison.code);quiescence.reject(poison);done.resolve()},cleanupMs)
   }
   job.cancel=()=>cancel(error('RENDERER_CLOSED'))
   const external=()=>cancel(error('ABORTED'));options.signal?.addEventListener('abort',external,{once:true})
   if(options.signal?.aborted)external()
   requestTimer=setTimeout(()=>cancel(error('RENDER_TIMEOUT')),timeoutMs)
   const finish=async(code,signal)=>{
    if(closedChild)return;closedChild=true
    notify('child-close',undefined,{exitCode:Number.isInteger(code)?code:null,exitSignal:signal===null?null:['SIGTERM','SIGKILL','SIGABRT'].includes(signal)?signal:'other'})
    try{
     try{await verifyTree()}catch(cause){const uncertain=error('VIEWER_TREE_UNCERTAIN');uncertain.cause=cause;throw uncertain}
     notify('tree-confirmed')
     if(candidate?.evidence&&onEvidence)try{onEvidence(candidate.evidence)}catch{/* diagnostics cannot affect the fence */}
     if(replyError)throw replyError
     if(candidate?.ok===false)throw error(typeof candidate.code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(candidate.code)?candidate.code:'VIEWER_CHILD_FAILED')
     if(code!==0||signal||!candidate)throw error('VIEWER_CHILD_FAILED')
     const value=candidate.value
     if(candidate.ok!==true||!value||!Buffer.isBuffer(value.png)||value.png.length<24||value.png.length>(technical?512:160)*1024||value.png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||!Number.isInteger(value.width)||!Number.isInteger(value.height)||value.width<1||value.height<1||value.width>2048||value.height>2048||value.png.readUInt32BE(16)!==value.width||value.png.readUInt32BE(20)!==value.height||value.scale!==1||typeof value.svg!=='string'||Buffer.byteLength(value.svg)>2*1024*1024||(parentRestore?typeof value.model!=='string'||Buffer.byteLength(value.model)>1024*1024:typeof value.nativeXML!=='string'||Buffer.byteLength(value.nativeXML)>5*1024*1024)||!value.runtime||!value.timings||!Array.isArray(value.warnings))throw error('VIEWER_CHILD_PROTOCOL')
     if(controller.signal.aborted)throw controller.signal.reason
     let nativeXML=value.nativeXML
     if(parentRestore){notify('parent-model-restore-start');try{const restored=await restoreModel(snapshot,value.model);nativeXML=restored?.xml;if(typeof nativeXML!=='string'||Buffer.byteLength(nativeXML)>5*1024*1024)throw error('VIEWER_CHILD_PROTOCOL');notify('parent-model-restore-succeeded')}catch(cause){notify('parent-model-restore-failed',cause?.code);throw cause}finally{notify('parent-model-restore-settled')}}
     if(controller.signal.aborted)throw controller.signal.reason
     const remaining=deadline-Date.now();if(remaining<1){cancel(error('RENDER_TIMEOUT'));throw controller.signal.reason}
     notify('parent-svg-fonts-start');let packaged
     try{packaged=await packageSVG(value.svg,{signal:controller.signal,timeoutMs:Math.min(30000,remaining)});notify('parent-svg-fonts-succeeded')}
     catch(cause){notify('parent-svg-fonts-failed',cause?.code);throw cause}
     finally{notify('parent-svg-fonts-settled')}
     if(controller.signal.aborted)throw controller.signal.reason
     if(!packaged||typeof packaged.svg!=='string'||Buffer.byteLength(packaged.svg)>2*1024*1024)throw error('VIEWER_CHILD_PROTOCOL')
     const {model,...rest}=value,rendered={...rest,nativeXML,svg:packaged.svg};transferSVGProof(packaged,rendered)
     if(!settled){settled=true;notify('result-accepted');result.resolve(rendered)}
    }catch(cause){
     if(cause?.code==='VIEWER_TREE_UNCERTAIN'){poison=error('VIEWER_CLEANUP_UNCERTAIN');notify('cleanup-uncertain',poison.code);quiescence.reject(poison);rejectResult(poison)}else{notify('result-failed',cause?.code);rejectResult(cause)}
    }finally{
     clearTimeout(requestTimer);clearTimeout(cleanupTimer);options.signal?.removeEventListener('abort',external)
     if(!poison){quiescence.resolve();if(active===job)active=undefined}
     done.resolve()
    }
   }
   try{
    if(!settled){
     child=spawnChild();let logs=0
     for(const stream of [child.stdout,child.stderr])stream?.on('data',chunk=>{logs+=chunk.length;if(logs>1024*1024){replyError=error('VIEWER_CHILD_OUTPUT_LIMIT');cancel(replyError)}})
     child.on('message',message=>{if(candidate!==undefined){replyError=error('VIEWER_CHILD_PROTOCOL');cancel(replyError)}else candidate=message})
     child.once('error',()=>{replyError??=error('VIEWER_CHILD_FAILED')})
     child.once('close',(code,signal)=>{void finish(code,signal)})
     child.send({type:'render',project:snapshot},cause=>{if(cause){replyError=error('VIEWER_CHILD_PROTOCOL');cancel(replyError)}})
    }else{clearTimeout(requestTimer);clearTimeout(cleanupTimer);options.signal?.removeEventListener('abort',external);active=undefined;quiescence.resolve();done.resolve()}
   }catch(cause){
    if(child){replyError=error('VIEWER_CHILD_FAILED');cancel(replyError)}
    else{clearTimeout(requestTimer);options.signal?.removeEventListener('abort',external);poison=error('VIEWER_CLEANUP_UNCERTAIN');poison.cause=cause;rejectResult(poison);quiescence.reject(poison);done.resolve()}
   }
  }catch(cause){result.reject(cause);quiescence.resolve()}
  return {result:result.promise,quiescence:quiescence.promise}
 }
 return {renderTracked,render:(project,options)=>renderTracked(project,options).result,async close(){closed=true;active?.cancel?.();await active?.done;if(poison)throw poison}}
}
