// Isolated fixed-sample renderer. A slot stays occupied until browser/tree,
// model restoration and the real packaging promise have all settled.
const SHA='7d38d7e6def41c8702974b3a401af58221c3fd1cbd375e44b338a53172776980'
const fail=code=>Object.assign(Error(code),{code})
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
export function createInProcessCDPRenderer({driver,sha256,restoreModel,packageSVG,transferSVGProof,onOutcome=()=>{},cleanupMs=10000}){
 if(typeof driver?.create!=='function'||typeof sha256!=='function'||typeof restoreModel!=='function'||typeof packageSVG!=='function'||typeof transferSVGProof!=='function'||!Number.isInteger(cleanupMs)||cleanupMs<1||cleanupMs>30000)throw fail('CDP_PROBE_CONFIG')
 let active,closed=false,poison
 function renderTracked(project,options={}){
  const result=deferred(),quiescence=deferred();void result.promise.catch(()=>{});void quiescence.promise.catch(()=>{})
  try{
   if(poison)throw poison;if(closed)throw fail('RENDERER_CLOSED');if(active)throw fail('RENDERER_BUSY')
   const serialized=JSON.stringify(project);if(typeof serialized!=='string'||Buffer.byteLength(serialized)>1024*1024)throw fail('VIEWER_PROBE_UNSUPPORTED')
   const snapshot=JSON.parse(serialized),xml=snapshot?.rendering?.engine?.xml,timeout=options.timeoutMs??60000
   if(!Number.isInteger(timeout)||timeout<1||timeout>60000||typeof xml!=='string'||Buffer.byteLength(xml)!==85521||sha256(xml)!==SHA||options.background!==undefined&&options.background!=='white'||options.scale!==undefined&&options.scale!==1)throw fail('VIEWER_PROBE_UNSUPPORTED')
   if(options.signal?.aborted)throw fail('ABORTED')
   const ctrl=new AbortController(),done=deferred(),job={done:done.promise,cancel:undefined};active=job
   let settled=false,cleanupTimer,timer,finished=false
   const notify=(phase,code)=>{try{onOutcome({phase,...(typeof code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(code)?{code}:{})})}catch{}}
   const rejectResult=error=>{if(!settled){settled=true;result.reject(error)}}
   const cancel=error=>{rejectResult(error);if(!ctrl.signal.aborted)ctrl.abort(error);if(!finished)cleanupTimer??=setTimeout(()=>{poison=fail('VIEWER_CLEANUP_UNCERTAIN');notify('cleanup-uncertain',poison.code);quiescence.reject(poison);done.resolve()},cleanupMs)}
   job.cancel=()=>cancel(fail('RENDERER_CLOSED'))
   const external=()=>cancel(fail('ABORTED'));options.signal?.addEventListener('abort',external,{once:true});if(options.signal?.aborted)external()
   timer=setTimeout(()=>cancel(fail('RENDER_TIMEOUT')),timeout)
   const deadline=Date.now()+timeout
   void(async()=>{
    try{
     if(ctrl.signal.aborted)throw ctrl.signal.reason
     const session=driver.create(),check=()=>{if(ctrl.signal.aborted)throw ctrl.signal.reason}
     let raw
     try{raw=await session.render(snapshot,ctrl.signal,cancel);check()}
     finally{try{await session.close()}catch{throw fail('VIEWER_CLEANUP_UNCERTAIN')}}
     check();notify('browser-tree-closed')
     if(!raw||typeof raw.model!=='string'||Buffer.byteLength(raw.model)>1024*1024||typeof raw.svg!=='string'||Buffer.byteLength(raw.svg)>1024*1024||!Buffer.isBuffer(raw.png)||raw.png.length<24||raw.png.length>512*1024)throw fail('VIEWER_CHILD_PROTOCOL')
     notify('parent-model-restore-start');const restored=await restoreModel(snapshot,raw.model);check()
     if(typeof restored?.xml!=='string'||Buffer.byteLength(restored.xml)>5*1024*1024)throw fail('VIEWER_CHILD_PROTOCOL')
     const remaining=deadline-Date.now();if(remaining<1){cancel(fail('RENDER_TIMEOUT'));throw ctrl.signal.reason}
     notify('parent-svg-fonts-start');const packaged=await packageSVG(raw.svg,{signal:ctrl.signal,timeoutMs:Math.min(30000,remaining)});check();notify('parent-svg-fonts-settled')
     if(typeof packaged?.svg!=='string'||Buffer.byteLength(packaged.svg)>2*1024*1024)throw fail('VIEWER_CHILD_PROTOCOL')
     const {model,...value}=raw,rendered={...value,nativeXML:restored.xml,svg:packaged.svg};transferSVGProof(packaged,rendered)
     if(!settled){settled=true;result.resolve(rendered);notify('result-accepted')}
    }catch(error){if(error?.code==='VIEWER_CLEANUP_UNCERTAIN'){poison=error;quiescence.reject(error)}rejectResult(error);notify('result-failed',error?.code)}
    finally{finished=true;clearTimeout(timer);clearTimeout(cleanupTimer);options.signal?.removeEventListener('abort',external);if(!poison){quiescence.resolve();if(active===job)active=undefined}done.resolve()}
   })()
  }catch(error){result.reject(error);quiescence.resolve()}
  return {result:result.promise,quiescence:quiescence.promise}
 }
 return {renderTracked,render:(...args)=>renderTracked(...args).result,async close(){closed=true;active?.cancel?.();await active?.done;if(poison)throw poison}}
}
