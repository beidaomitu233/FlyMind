// Minimal private CDP transport for the sandboxed, no-page probe only.
export function createProbeCDPClient({readable,writable,createDecoder,frameLimit=65536}) {
 if(!readable||!writable||typeof createDecoder!=='function'||!Number.isSafeInteger(frameLimit)||frameLimit<1024||frameLimit>1024*1024)throw Error('CDP_PROBE_CONFIG')
 let next=1,closed=false,late=0,events=0;const pending=new Map()
 const failure=code=>Object.assign(new Error(code),{code})
 function finish(id,error,value){const item=pending.get(id);if(!item)return;pending.delete(id);clearTimeout(item.timer);item.signal?.removeEventListener('abort',item.onAbort);if(error)item.reject(error);else item.resolve(value)}
 function fail(error){if(closed)return;closed=true;for(const id of pending.keys())finish(id,error)}
 const decode=createDecoder(message=>{
  if(Object.hasOwn(message,'id')){
   if(!Number.isSafeInteger(message.id)||message.id<1)throw Error('invalid id')
   if(!pending.has(message.id)){late++;return}
   if(Object.hasOwn(message,'error')){finish(message.id,failure('CDP_COMMAND_FAILED'));return}
   if(!Object.hasOwn(message,'result')||!message.result||typeof message.result!=='object'||Array.isArray(message.result))throw Error('invalid result')
   finish(message.id,undefined,message.result);return
  }
  if(typeof message.method!=='string'||message.method.length>256)throw Error('invalid event')
  events++
 },frameLimit)
 const onData=chunk=>{try{if(!Buffer.isBuffer(chunk))throw Error('invalid pipe data');decode(chunk)}catch{fail(failure('CDP_PROTOCOL_FAILED'))}}
 const onEnd=()=>fail(failure('CDP_DISCONNECTED'))
 readable.on('data',onData);readable.on('end',onEnd);readable.on('close',onEnd);readable.on('error',onEnd);writable.on('error',onEnd);writable.on('close',onEnd)
 function send(method,{signal,timeoutMs=3000}={}){
  if(closed)return Promise.reject(failure('CDP_DISCONNECTED'))
  if(!['Browser.getVersion','Browser.close'].includes(method)||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>15000)return Promise.reject(failure('CDP_PROBE_CONFIG'))
  if(signal?.aborted)return Promise.reject(signal.reason??failure('ABORTED'))
  if(pending.size>=2)return Promise.reject(failure('CDP_BUSY'))
  const id=next++,payload=Buffer.from(JSON.stringify({id,method})+'\0')
  return new Promise((resolve,reject)=>{
   const item={resolve,reject,signal,onAbort:()=>finish(id,signal.reason??failure('ABORTED'))};pending.set(id,item)
   item.timer=setTimeout(()=>finish(id,failure('CDP_TIMEOUT')),timeoutMs)
   signal?.addEventListener('abort',item.onAbort,{once:true})
   if(signal?.aborted){item.onAbort();return}
   try{writable.write(payload,error=>{if(error)fail(failure('CDP_DISCONNECTED'))})}catch{fail(failure('CDP_DISCONNECTED'))}
  })
 }
 // Keep error listeners until these private streams themselves are discarded;
 // destroying a pipe after close can still emit an asynchronous error.
 function close(){fail(failure('CDP_DISCONNECTED'));readable.removeListener('data',onData);readable.removeListener('end',onEnd);readable.removeListener('close',onEnd);writable.removeListener('close',onEnd)}
 return {send,close,stats:()=>({pending:pending.size,late,events})}
}
