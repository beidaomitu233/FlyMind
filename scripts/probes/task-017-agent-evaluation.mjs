// Evaluate actual Agent submissions as data. Each run has an empty, temporary workspace.
// node --import tsx scripts/probes/task-017-agent-evaluation.mjs --equipment < tests/fixtures/agent-evaluation/equipment.json
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {stdin} from 'node:process'
import {DiagramStore} from '../../server/store.ts'
import {NativeDiagramService} from '../../server/application/native-diagrams.ts'
import {NativeDrawioRenderer} from '../../server/rendering/renderer.ts'
import {attr,parseNative} from '../../src/drawing/engine/drawio/xml.ts'
import {mainEntry} from '../../src/drawing/engine/drawio/state.ts'
import {absoluteRouteBox,inspectNativeLayout,nativeReadonlyRoutes} from '../../src/drawing/engine/drawio/routing.ts'
import {projectDrawio} from '../../src/drawing/engine/drawio/index.ts'
import {applyContentOperations,composeDocument,extractContent} from '../../src/drawing/core/layers.ts'

const suites={process:['flowchart','swimlane'],structure:['architecture','technical'],information:['mindmap','dataflow']}
const suite=process.argv[2]
const single=suite==='--single',six=suite==='--equipment-six',paired=suite==='--equipment'||six
assert.ok(!suite||single||paired||Object.hasOwn(suites,suite),'Expected process, structure, information, --equipment or --single')
async function readCase(){
 let input=''
 stdin.setEncoding('utf8')
 for await(const part of stdin){
  input+=part
  assert.ok(input.length<=250000,'Sample exceeds 250000 characters')
 }
 const data=JSON.parse(input.replace(/^\uFEFF/,''))
 if(paired){
  assert.ok(Array.isArray(data))
  const expected=six?Object.values(suites).flat():['flowchart','mindmap']
  assert.deepEqual(data.map(item=>item.content?.kind).sort(),expected.sort())
  for(const {content} of data)assert.equal(content.id,'eval-'+content.kind+'-1')
  return data.map(checkCase)
 }
 return checkCase(data)
}
function checkCase(sample){
 const {id,kind}=sample.content??{}
 assert.ok(Object.values(suites).flat().includes(kind),'Unknown diagram kind')
 assert.ok(typeof id==='string'&&[1,2,3,4,5].some(i=>id==='eval-'+kind+'-'+i),'Invalid sample id')
 assert.ok(typeof sample.prompt==='string'&&typeof sample.change==='string'&&Array.isArray(sample.operations))
 return sample
}
const sample=single||paired?await readCase():undefined
const out=resolve('output/playwright/task-017',single?'single/'+sample.content.id:six?'equipment-six':paired?'equipment':suite||'full')
await mkdir(out,{recursive:true})
const report={scope:'Agent content evaluated through NativeDiagramService and draw.io. Visual review separate.',mode:single?'single':suite||'full',cases:[]}
const root=await mkdtemp(join(tmpdir(),'flymind-agent-eval-'))
const store=new DiagramStore(root)
const service=new NativeDiagramService(store,true)
const renderer=new NativeDrawioRenderer()
const describe=e=>({code:e.code||e.name,message:e.message.slice(0,400)})
let equipmentGroup
const routeAxisTolerance=2,significantCollinearLength=48,backgroundTolerance=.5
function overlappingRouteLength(first,second){
 const segments=points=>points.slice(1).flatMap((point,index)=>{
  const previous=points[index],vertical=previous.x===point.x,horizontal=previous.y===point.y
  if(!vertical&&!horizontal)return []
  const from=vertical?previous.y:previous.x,to=vertical?point.y:point.x
  return from===to?[]:[{vertical,axis:vertical?previous.x:previous.y,low:Math.min(from,to),high:Math.max(from,to)}]
 })
 const a=segments(first),b=segments(second),tracks=new Map()
 for(const one of a)for(const other of b){
  if(one.vertical!==other.vertical||Math.abs(one.axis-other.axis)>routeAxisTolerance)continue
  const low=Math.max(one.low,other.low),high=Math.min(one.high,other.high)
  if(high<=low)continue
  const key=[one.vertical,one.axis,other.axis].join(':')
  if(!tracks.has(key))tracks.set(key,[])
  tracks.get(key).push({low,high})
 }
 let longest=0
 for(const intervals of tracks.values()){
  intervals.sort((one,other)=>one.low-other.low)
  let start=0,end=-Infinity
  for(const {low,high} of intervals){
   if(low>end+1)start=low
   end=Math.max(end,high)
   longest=Math.max(longest,end-start)
  }
 }
 return longest
}
function flowchartGeometryIssues(native,before,after){
 const background=[...native.cells.values()].find(entry=>attr(entry.object,'fmType')==='decoration'&&attr(entry.object,'fmRole')==='flowchart-background')
 assert.ok(background,'Missing flowchart background')
 const frame=absoluteRouteBox(native,background),outsideBackground=[]
 for(const node of after.nodes){
  const item=absoluteRouteBox(native,mainEntry(native,'node',node.id))
  const overflow=Object.fromEntries(Object.entries({
   left:frame.x-item.x,
   top:frame.y-item.y,
   right:item.x+item.w-(frame.x+frame.w),
   bottom:item.y+item.h-(frame.y+frame.h)
  }).filter(([,value])=>value>backgroundTolerance).map(([key,value])=>[key,Math.ceil(value*10)/10]))
  if(Object.keys(overflow).length)outsideBackground.push({id:node.id,overflow})
 }
 const prior=new Map(before.edges.map(edge=>[edge.id,edge])),routes=new Map(nativeReadonlyRoutes(native).map(route=>[route.id,route.points]))
 const routePoints=edge=>routes.get(mainEntry(native,'edge',edge.id).id)
 const changed=after.edges.filter(edge=>{
  if(edge.kind==='feedback')return false
  const original=prior.get(edge.id)
  return !original||original.source!==edge.source||original.target!==edge.target
 })
 const feedback=after.edges.filter(edge=>edge.kind==='feedback'),collinearRoutes=[]
 for(const main of changed)for(const line of feedback){
  if([main.source,main.target].some(id=>id===line.source||id===line.target))continue
  const first=routePoints(main),second=routePoints(line)
  assert.ok(first?.length>=2&&second?.length>=2,`Missing route for ${main.id} or ${line.id}`)
  const length=overlappingRouteLength(first,second)
  if(length>=significantCollinearLength)collinearRoutes.push({main:main.id,feedback:line.id,length:Math.ceil(length*10)/10})
 }
 return {outsideBackground,collinearRoutes}
}
function verifyEquipment(before,after){
 const a=before.document.content,b=after.document.content
 const first=parseNative(before.document.rendering.engine.xml),last=parseNative(after.document.rendering.engine.xml)
 const added=b.nodes.filter(n=>!a.nodes.some(original=>original.id===n.id))
 assert.equal(added.length,1)
 const [scan]=added
 if(['mindmap','flowchart','swimlane'].includes(a.kind))assert.match(scan.label,/扫码/)
 for(const key of ['id','kind','title','groups','lanes','phases'])assert.deepEqual(b[key],a[key])
 assert.deepEqual(b.nodes.filter(n=>n.id!==scan.id),a.nodes)
 const moved=[],restyled=[]
 for(const node of a.nodes){
  const old=mainEntry(first,'node',node.id),current=mainEntry(last,'node',node.id)
  const box=absoluteRouteBox(first,old),next=absoluteRouteBox(last,current)
  if(['x','y','w','h'].some(key=>box[key]!==next[key]))moved.push(node.id)
  if(attr(old.cell,'style')!==attr(current.cell,'style'))restyled.push(node.id)
 }
 if(a.kind==='mindmap'){
  assert.deepEqual(b.edges,a.edges)
  const roots=a.nodes.filter(n=>!n.parentId)
  assert.equal(roots.length,1)
  const branches=a.nodes.filter(n=>n.parentId===roots[0].id)
  assert.equal(branches.length,3)
  for(const name of ['借用资格','设备选择','交付准备']){
   const branch=branches.find(n=>n.label===name)
   assert.ok(branch,name)
   assert.equal(a.nodes.filter(n=>n.parentId===branch.id).length,2)
   if(name==='交付准备')assert.equal(scan.parentId,branch.id)
  }
 }else if(a.kind==='architecture'||a.kind==='technical'||a.kind==='dataflow'){
  assert.deepEqual(b.edges.filter(e=>e.source!==scan.id&&e.target!==scan.id),a.edges)
  if(a.kind==='architecture'){
   assert.match(scan.label,/核验/)
   assert.match(a.groups.find(group=>group.id===scan.groupId)?.label??'',/业务/)
  }else if(a.kind==='technical'){
   assert.match(scan.technology??'',/^minio$/i)
   assert.ok(b.edges.some(e=>e.target===scan.id&&a.nodes.some(n=>n.id===e.source&&/spring/i.test(n.technology))))
  }else{
   assert.match(scan.label,/扫码/)
   assert.ok(b.edges.some(e=>e.source===scan.id&&a.nodes.some(n=>n.id===e.target&&/登记/.test(n.label))))
  }
 }else{
  if(a.kind==='swimlane')assert.match(a.lanes.find(lane=>lane.id===scan.laneId)?.label??'',/仓管/)
  const register=a.nodes.find(n=>/登记/.test(n.label)),deliver=a.nodes.find(n=>/交付/.test(n.label))
  assert.ok(register&&deliver,'Missing registration or delivery')
  const edge=a.edges.find(e=>e.source===register.id&&e.target===deliver.id)
  assert.ok(edge,'Missing original handover edge')
  assert.deepEqual(b.edges.filter(e=>e.source!==scan.id&&e.target!==scan.id),a.edges.filter(e=>e!==edge))
  assert.ok(b.edges.some(e=>e.source===register.id&&e.target===scan.id))
  assert.ok(b.edges.some(e=>e.source===scan.id&&e.target===deliver.id))
  assert.equal(b.edges.length,a.edges.length+1)
  const decision=a.nodes.find(n=>n.kind==='decision')
  const exits=a.edges.filter(e=>e.source===decision?.id)
  assert.equal(exits.length,2)
  assert.ok(exits.every(e=>e.label?.trim())&&exits[0].label!==exits[1].label)
  assert.ok(a.edges.some(e=>e.kind==='feedback'),'No return path')
  if(a.kind==='swimlane'){
   const scanBox=absoluteRouteBox(last,mainEntry(last,'node',scan.id)),deliverBox=absoluteRouteBox(last,mainEntry(last,'node',deliver.id))
   assert.ok(scanBox.y+scanBox.h<=deliverBox.y+1,'swimlane insertion must precede delivery visually')
   const downstream=new Set([deliver.id])
   for(let changed=true;changed;){
    changed=false
    for(const item of a.edges)if(downstream.has(item.source)&&!downstream.has(item.target)){downstream.add(item.target);changed=true}
   }
   assert.ok(moved.every(id=>downstream.has(id)),'swimlane insertion moved an unrelated upstream node')
   assert.ok(!moved.includes(register.id),'swimlane insertion moved the predecessor')
  }
 }
 const geometry=a.kind==='flowchart'?flowchartGeometryIssues(last,a,b):undefined
 return {moved,restyled,added:scan.label,...(geometry??{})}
}
async function verify(record,expected,step){
 const {content,rendering}=record.document
 const snapshot={revision:record.revision,nodes:content.nodes.length,edges:content.edges.length}
 try{
  assert.deepEqual(content,expected)
  const xml=rendering.engine.xml
  const layout=inspectNativeLayout(parseNative(xml),true)
  snapshot.issues=layout.filter(issue=>issue.code!=='UNREADABLE_ASPECT_RATIO')
  const aspect=layout.filter(issue=>issue.code==='UNREADABLE_ASPECT_RATIO')
  if(aspect.length)snapshot.advisories=aspect
  const path=join(out,content.id+'-'+step)
  await writeFile(path+'.drawio',xml)
  const result=await renderer.render(record.document)
  await writeFile(path+'.png',result.png)
  snapshot.size=[result.width,result.height]
  assert.deepEqual((await projectDrawio(result.nativeXML)).content,content)
  snapshot.ok=snapshot.issues.length===0
 }catch(error){snapshot.error=describe(error)}
 return snapshot
}
async function evaluate({prompt,content,change,operations}){
 const {id,kind}=content
 const row={id,kind,prompt,change}
 report.cases.push(row)
 let stage='create'
 try{
  assert.ok(prompt?.trim()&&change?.trim()&&operations?.length)
  const created=await service.createAI({requestId:'create-'+id,taskName:paired?'实验室设备借用':kind+'评测',content},service.dataRootId)
  assert.equal(created.revision,1)
  assert.ok(created.workspaceGroupId)
  if(paired){
   equipmentGroup??=created.workspaceGroupId
   assert.equal(created.workspaceGroupId,equipmentGroup)
   row.group=created.workspaceGroupId
  }
  const original=await service.get(id)
  row.create=await verify(original,content,'1')
  stage='edit'
  const edited=await service.patchAI(id,{requestId:'patch-'+id,expectedRevision:1,operations},service.dataRootId)
  assert.equal(edited.revision,2)
  const saved=await service.get(id)
  assert.equal(saved.workspaceGroupId,created.workspaceGroupId)
  assert.equal(saved.revision,2)
  assert.notDeepEqual(saved.document.content,original.document.content)
  const expected=extractContent(applyContentOperations(composeDocument(content),operations))
  row.edit=await verify(saved,expected,'2')
  if(paired){
   stage='incremental'
   row.incremental=verifyEquipment(original,saved)
   // Generated architecture layers can rebalance when adding a module.
   if(!['architecture','swimlane'].includes(row.kind))assert.deepEqual(row.incremental.moved,[])
   assert.deepEqual(row.incremental.restyled,[])
   if(row.kind==='flowchart'){
    assert.deepEqual(row.incremental.outsideBackground,[])
    assert.deepEqual(row.incremental.collinearRoutes,[])
   }
  }
 }catch(error){row[stage]={...row[stage],error:describe(error)}}
 row.ok=!!(row.create?.ok&&row.edit?.ok&&!row.incremental?.error)
 console.log(id,row.create?.ok?'created':row.create?.error?.code||'inspect',row.edit?.ok?'edited':row.edit?.error?.code||'inspect')
 await writeFile(join(out,'report.json'),JSON.stringify(report,null,2))
}
try{
 await store.init({seedExamples:false})
 if(single)await evaluate(sample)
 else if(paired)for(const item of sample)await evaluate(item)
 else for(const [key,kinds] of Object.entries(suites)){
  if(suite&&key!==suite)continue
  const samples=JSON.parse(await readFile(resolve('tests/fixtures/agent-evaluation',key+'.json'),'utf8'))
  assert.ok(Array.isArray(samples)&&samples.length===10)
  const expected=kinds.flatMap(kind=>Array.from({length:5},(_,i)=>'eval-'+kind+'-'+(i+1)))
  assert.deepEqual(samples.map(item=>item.content.id).sort(),expected.sort())
  for(const sample of samples){
   assert.ok(sample.content.id.startsWith('eval-'+sample.content.kind+'-'))
   await evaluate(sample)
  }
 }
 report.passed=report.cases.filter(row=>row.ok).length
 report.total=report.cases.length
 assert.equal(report.total,single?1:six?6:paired?2:suite?10:30)
 report.completeCoverage=!suite&&report.total===30
 if(report.passed!==report.total)process.exitCode=1
 await writeFile(join(out,'report.json'),JSON.stringify(report,null,2))
}finally{
 await renderer.close()
 await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})
}
