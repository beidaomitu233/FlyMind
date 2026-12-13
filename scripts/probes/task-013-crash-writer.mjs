// TASK-013 isolated crash writer. It uses only the temporary SQLite root passed
// by the test harness and intentionally waits before/after the durable commit so
// the parent can terminate the process at a controlled write boundary.
import {DiagramStore} from '../../server/store.ts'
import {NativeDiagramService} from '../../server/application/native-diagrams.ts'

const [root,round,mode]=process.argv.slice(2)
if(!root||!/^\d+$/.test(round||'')||!['before','after'].includes(mode||''))throw new Error('usage: task-013-crash-writer.mjs <isolated-root> <round> <before|after>')
if(!root.includes('flymind-task-013-'))throw new Error('refusing to write outside an isolated TASK-013 temporary root')
const diagramId='task013-canvas'
const label='强退'+round
const setCellValue=(xml,cell,value)=>{
  const pattern=new RegExp('(id="'+cell+'" value=")[^"]*(")')
  if(!pattern.test(xml))throw new Error('fixture cell not found')
  return xml.replace(pattern,'$1'+value+'$2')
}
const hold=()=>new Promise(resolve=>setTimeout(resolve,60000))
const store=new DiagramStore(root)
await store.init({seedExamples:false})
const service=new NativeDiagramService(store,true)
const current=await service.getDrawing(diagramId)
const request={xml:setCellValue(current.document.rendering.engine.xml,'a',label),expectedRevision:current.revision,requestId:'crash-'+round}
console.log(JSON.stringify({type:'request',mode,request}))
const original=store.commitNativeDrawing.bind(store)
store.commitNativeDrawing=async(...args)=>{
  if(mode==='before'){
    console.log(JSON.stringify({type:'before-commit',requestId:request.requestId}))
    await hold()
  }
  const result=await original(...args)
  if(mode==='after'){
    console.log(JSON.stringify({type:'after-commit',requestId:request.requestId,revision:result.revision}))
    await hold()
  }
  return result
}
try{
  const record=await service.saveEditor(diagramId,request,service.dataRootId)
  console.log(JSON.stringify({type:'completed',requestId:request.requestId,revision:record.revision}))
}catch(error){
  console.log(JSON.stringify({type:'error',requestId:request.requestId,message:error?.message||String(error),code:error?.code,status:error?.status}))
  process.exitCode=1
}
