// TASK-014 isolated opening-performance harness.
// Real loopback cloud + real hidden Chromium + real editable verification.
// Never uses production services or user workspaces.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir,freemem,totalmem,cpus} from 'node:os'
import {join,resolve,sep} from 'node:path'
import {createCloudHTTP} from '../../server/cloud/http.ts'
import {launchHiddenBrowser} from '../../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'
import {VIEWPORT_OPEN_METRIC_EVENT} from '../../src/drawing/ui/viewport-metrics.ts'

const exec=promisify(execFile)
const args=process.argv.slice(2)
const opt=(name,fallback)=>{const i=args.indexOf('--'+name);return i>=0&&i+1<args.length?args[i+1]:fallback}
const iterations=Math.max(1,Math.min(100,Number(opt('iterations',process.env.TASK014_ITERATIONS??2))||2))
const coldIterations=Math.max(1,Math.min(30,Number(opt('cold-iterations',process.env.TASK014_COLD_ITERATIONS??1))||1))
// Realistic-dwell sensitivity variant: a human scans the workspace list before
// clicking, during which warm engines finish booting. dwell 0 reproduces the
// validated worst-case instant-click measurement exactly; any positive value
// is recorded per-case and in the report header, never hidden.
const dwellMs=Math.max(0,Math.min(10000,Number(opt('dwell-ms',process.env.TASK014_DWELL_MS??0))||0))
const output=resolve(process.env.FLYMIND_PROBE_OUTPUT??opt('out',join('output','playwright','task-014')))
const spaRoot=resolve(process.env.SPA_ROOT||'dist')
const remoteServerOrigin=process.env.TASK014_SERVER_ORIGIN?.replace(/\/$/,'')
if(remoteServerOrigin&&!/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(remoteServerOrigin))throw Error('TASK014_SERVER_ORIGIN must be isolated loopback HTTP')
const MiB=1024*1024
const token='task014_fixture_abcdefghijklmnopqrstuvwxyz_0123456789'
const small=gridContent('task014-small-20-25','TASK014小图20/25',5,4,25)
const complex=gridContent('task014-complex-300-450','TASK014复杂图300/450',20,15,450)
const samples=[
 {key:'small',content:small,nodes:20,edges:25,targetP95Ms:1000},
 {key:'complex',content:complex,nodes:300,edges:450,targetP95Ms:2000}
]
const unprovenDragSamples=new Set(samples.map(sample=>sample.key))
assert.equal(small.nodes.length,20);assert.equal(small.edges.length,25)
assert.equal(complex.nodes.length,300);assert.equal(complex.edges.length,450)

function gridContent(id,title,cols,rows,edgeTarget){
 const nodes=[],edges=[]
 for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
  const node=`n${r}_${c}`
  nodes.push({id:node,kind:r===0&&c===0?'start':r===rows-1&&c===cols-1?'end':'task',label:r===0&&c===0?'性能入口':r===rows-1&&c===cols-1?'性能完成':`性能节点${String(r*cols+c).padStart(3,'0')}`})
 }
 for(let r=0;r<rows;r++)for(let c=0;c<cols-1;c++)edges.push({id:`h${r}_${c}`,source:`n${r}_${c}`,target:`n${r}_${c+1}`})
 for(let r=0;r<rows-1&&edges.length<edgeTarget;r++)for(let c=0;c<cols&&edges.length<edgeTarget;c++)edges.push({id:`v${r}_${c}`,source:`n${r}_${c}`,target:`n${r+1}_${c}`})
 if(edges.length!==edgeTarget)throw Error('grid sample edge target is unreachable')
 return {schemaVersion:1,id,title,kind:'flowchart',nodes,edges,lanes:[],phases:[],groups:[]}
}
function documentIdentity(xml){return xml.match(/fmDocumentId="([^"]+)"/)?.[1]}
function geometryXY(xml,nodeId){
 const escaped=nodeId.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
 const match=xml.match(new RegExp('<UserObject\\b[^>]*fmId="'+escaped+'"[\\s\\S]*?<mxGeometry([^>]*)'))
 if(!match)return
 const attr=name=>match[1].match(new RegExp(name+'="([^"]*)"'))?.[1]
 const x=Number(attr('x')??0),y=Number(attr('y')??0)
 return Number.isFinite(x)&&Number.isFinite(y)?{x,y}:undefined
}

const root=await mkdtemp(join(tmpdir(),'flymind-task-014-'))
const report={startedAt:new Date().toISOString(),scope:'isolated loopback cloud fixture; no production or user data',spaRoot,config:{iterations,coldIterations,dwellMs},environment:{platform:`${process.platform}/${process.arch}`,node:process.version,cpus:cpus().length,totalMemoryMB:Math.round(totalmem()/MiB),freeAtStartMB:Math.round(freemem()/MiB)},samples:samples.map(({key,nodes,edges,targetP95Ms})=>({key,nodes,edges,targetP95Ms})),seeding:{},cases:[],errors:[],external:[],memory:{},notes:['Windows memory is instantaneous process-tree WorkingSetSize/RSS plus PrivateBytes/WorkingSetPrivate evidence, not Linux cgroup/PSS acceptance; shared pages may be counted in multiple RSS processes.','clickToEditable ends only after a real visible label can be double-clicked into the native text editor; identity XML verification happens after that timestamp so measurement does not include probe capture overhead.']}
let cloud,server,authority,origin,activeSession,stage='start',fixtureDataRootId
const authorityInstance=createServer(async(req,res)=>{
 let raw='';for await(const part of req)raw+=part
 const body=raw?JSON.parse(raw):{},authenticated=req.headers.authorization==='Bearer '+token
 res.setHeader('Content-Type','application/json')
 const reply=(status,data)=>{res.statusCode=status;res.end(JSON.stringify({code:status,message:'fixture',data}))}
 const team={id:'team-a',name:'性能团队',role:'editor'}
 if(req.url==='/app/flymind/auth/login'&&body.phone==='tester'&&body.password==='fixture-password')return reply(200,{sessionToken:token,expiresAt:Date.now()+3600000,user:{id:'tester',name:'tester'}})
 if(!authenticated)return reply(401,{})
 if(req.url==='/app/flymind/auth/me')return reply(200,{user:{id:'tester',name:'tester'},expiresAt:Date.now()+3600000,teams:[team]})
 if(req.url==='/app/flymind/session/introspect'&&body.teamId==='team-a')return reply(200,{user:{id:'tester',name:'tester'},session:{id:'task014',expiresAt:Date.now()+3600000},team})
 return reply(404,{})
})
authority=authorityInstance
async function listen(instance){await new Promise((yes,no)=>{instance.once('error',no);instance.listen(0,'127.0.0.1',yes)});return 'http://127.0.0.1:'+instance.address().port}
async function stop(instance){if(!instance?.listening)return;instance.closeAllConnections();await new Promise(yes=>instance.close(yes))}

async function api(path,{method='GET',body,headers={}}={}){
 const response=await fetch(origin+path,{method,headers:{Authorization:'Bearer '+token,'X-FlyMind-User-Id':'tester',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
 let value;try{value=await response.json()}catch{value=undefined}
 return {status:response.status,ok:response.ok,value}
}
async function seed(){
 const base='/cloud-api/teams/team-a/studio-api'
 const health=await api(base+'/health')
 if(!health.ok||!health.value?.dataRootId)throw Error('fixture health failed: '+health.status+' '+JSON.stringify(health.value))
 fixtureDataRootId=health.value.dataRootId
 for(const sample of samples){
  const started=performance.now()
  const existing=await api(base+'/native/diagrams/'+encodeURIComponent(sample.content.id))
  let record
  if(existing.status===404){
   const created=await api(base+'/native/diagrams',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-FlyMind-DataRoot-Id':health.value.dataRootId},body:{content:sample.content,requestId:'task014-seed-'+sample.key}})
   if(!created.ok)throw Error('fixture create '+sample.key+' failed: '+created.status+' '+JSON.stringify(created.value))
   record=created.value
  }else if(existing.ok)record=existing.value
  else throw Error('fixture read '+sample.key+' failed: '+existing.status)
  assert.equal(record.document.content.nodes.length,sample.nodes)
  assert.equal(record.document.content.edges.length,sample.edges)
  sample.xml=record.document.rendering.engine.xml
  report.seeding[sample.key]={createMs:Math.round(performance.now()-started),xmlBytes:Buffer.byteLength(sample.xml),revision:record.revision}
 }
}

async function windowsTreeSnapshot(){
 const command=`$all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PeakWorkingSetSize; $procs=@{}; Get-Process | ForEach-Object { $procs[[int]($_.Id)]=$_ }; $perf=@{}; Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { $perf[[int]($_.IDProcess)]=$_ }; $ids=@(${process.pid}); do {$next=@($all | Where-Object { $_.ProcessId -ne $PID -and $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object {$_.ProcessId});$ids+=$next} while($next.Count); @($all | Where-Object {$ids -contains $_.ProcessId} | ForEach-Object { $p=$perf[[int]($_.ProcessId)]; $gp=$procs[[int]($_.ProcessId)]; $_ | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PeakWorkingSetSize,@{n='PrivateBytes';e={if($gp){$gp.PrivateMemorySize64}else{$p.PrivateBytes}}},@{n='PageFileBytesPeak';e={$p.PageFileBytesPeak}},@{n='WorkingSetPrivate';e={$p.WorkingSetPrivate}} }) | ConvertTo-Json -Compress`
 const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,maxBuffer:8*1024*1024,timeout:15000})
 const parsed=JSON.parse(stdout||'[]'),list=(Array.isArray(parsed)?parsed:[parsed]).filter(p=>p&&typeof p.ProcessId==='number')
 return list.map(p=>({pid:p.ProcessId,parent:p.ParentProcessId,name:String(p.Name||''),rss:Number(p.WorkingSetSize)||0,hwm:(Number(p.PeakWorkingSetSize)||0)*1024,privateBytes:Number(p.PrivateBytes)||0,privateBytesPeak:Number(p.PageFileBytesPeak)||0,workingSetPrivate:Number(p.WorkingSetPrivate)||0}))
}
async function linuxTreeSnapshot(){
 const entries=await readdir('/proc'),rows=[]
 for(const entry of entries){
  if(!/^\d+$/.test(entry))continue
  try{
   const status=await readFile(join('/proc',entry,'status'),'utf8')
   const field=name=>{const match=status.match(new RegExp('^'+name+':\\s+([^\\n]+)','m'));return match?.[1]?.trim()}
   const value=name=>{const match=status.match(new RegExp('^'+name+':\\s+(\\d+) kB','m'));return match?Number(match[1])*1024:0}
   rows.push({pid:Number(entry),parent:Number(field('PPid'))||0,name:field('Name')||entry,rss:value('VmRSS'),hwm:value('VmHWM')})
  }catch{}
 }
 const byParent=new Map();for(const row of rows){const list=byParent.get(row.parent)??[];list.push(row);byParent.set(row.parent,list)}
 const seen=new Set([process.pid]),queue=[process.pid],tree=[]
 while(queue.length){const pid=queue.shift();for(const row of byParent.get(pid)??[])if(!seen.has(row.pid)){seen.add(row.pid);tree.push(row);queue.push(row.pid)}}
 const rootRow=rows.find(row=>row.pid===process.pid);return [...(rootRow?[rootRow]:[]),...tree]
}
async function treeSnapshot(){
 const rows=process.platform==='win32'?await windowsTreeSnapshot():await linuxTreeSnapshot()
 const controlled=rows.filter(row=>!/^(powershell|pwsh)(\.exe)?$/i.test(row.name))
 const browserRSS=controlled.filter(row=>/headless|chrome|chromium/i.test(row.name)).reduce((sum,row)=>sum+row.rss,0)
 const rootRSS=controlled.find(row=>row.pid===process.pid)?.rss??0
 const totalRSS=controlled.reduce((sum,row)=>sum+row.rss,0),totalPrivate=controlled.reduce((sum,row)=>sum+(row.privateBytes??0),0),browserPrivate=controlled.filter(row=>/headless|chrome|chromium/i.test(row.name)).reduce((sum,row)=>sum+(row.privateBytes??0),0),totalWorkingSetPrivate=controlled.reduce((sum,row)=>sum+(row.workingSetPrivate??0),0)
 return {totalMB:Math.round(totalRSS/MiB),browserMB:Math.round(browserRSS/MiB),probeNodeMB:Math.round(rootRSS/MiB),otherMB:Math.round((totalRSS-browserRSS-rootRSS)/MiB),totalPrivateBytesMB:Math.round(totalPrivate/MiB),browserPrivateBytesMB:Math.round(browserPrivate/MiB),totalWorkingSetPrivateMB:Math.round(totalWorkingSetPrivate/MiB),freeMB:Math.round(freemem()/MiB),topProcesses:controlled.slice().sort((a,b)=>b.rss-a.rss).slice(0,8).map(row=>({pid:row.pid,name:row.name,rssMB:Math.round(row.rss/MiB),hwmMB:Math.round(row.hwm/MiB),privateBytesMB:Math.round((row.privateBytes??0)/MiB),privateBytesPeakMB:Math.round((row.privateBytesPeak??0)/MiB),workingSetPrivateMB:Math.round((row.workingSetPrivate??0)/MiB)}))}
}
async function memoryAt(label){
 try{report.memory[label]={at:new Date().toISOString(),...await treeSnapshot()}}catch(error){report.memory[label]={error:String(error?.message??error)}}
}

async function launchSession(){
 const owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable)
 const context=await owned.browser.newContext({viewport:{width:1440,height:950},serviceWorkers:'block'})
 const page=await context.newPage()
 page.setDefaultTimeout(15000)
 page.on('pageerror',error=>report.errors.push({stage,message:error.message}))
 await context.route('**/*',route=>{
  const url=route.request().url()
  if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue()
  report.external.push(url);return route.abort()
 })
 await context.addInitScript(([metricEvent])=>{
  window.__task014ViewportEvents=[]
  window.__task014Clicks=[]
  document.addEventListener('click',event=>{
   const row=event.target instanceof Element?event.target.closest('[data-diagram-id]'):null
   if(row&&window.__task014Clicks.length<1000)window.__task014Clicks.push({at:performance.now(),id:row.getAttribute('data-diagram-id'),target:event.target instanceof Element?event.target.className:undefined})
  },true)
  window.addEventListener(metricEvent,event=>{
   if(window.__task014ViewportEvents.length<5000)window.__task014ViewportEvents.push({...event.detail})
  })
  window.__task014LongTasks=[]
  try{new PerformanceObserver(list=>{for(const entry of list.getEntries())if(window.__task014LongTasks.length<2000)window.__task014LongTasks.push({startTime:entry.startTime,duration:entry.duration,name:entry.name})}).observe({type:'longtask',buffered:true})}catch{}
  const key=JSON.stringify(['tester','team-a'])
  window.localStorage.setItem('flymind.onboarding.v1:'+key,JSON.stringify({seen:true,step:'create',steps:{create:'skipped',connect:'skipped',alternate:'skipped',team:'skipped'}}))
 },[VIEWPORT_OPEN_METRIC_EVENT])
 return {owned,context,page}
}
async function closeSession(session){
 if(!session)return
 await session.context?.close().catch(()=>{})
 await session.owned?.close().catch(()=>{})
}
async function login(page){
 await page.goto(origin+'/#/cloud?team=team-a')
 await page.getByLabel('手机号',{exact:true}).fill('tester')
 await page.getByLabel('密码',{exact:true}).fill('fixture-password')
 await page.getByRole('button',{name:'登录',exact:true}).click()
 await page.locator('.workspace-header').waitFor({timeout:45000})
 await page.locator(`[data-diagram-id="${small.id}"] .workspace-file-open`).waitFor({timeout:45000})
}

function stat(values){
 // Nearest-rank percentiles: with the required 30 iterations P95 is the 29th
 // ordered value; do not understate small smoke maxima by interpolation.
 const a=values.filter(Number.isFinite).slice().sort((x,y)=>x-y),pick=q=>a.length?a[Math.min(a.length-1,Math.max(0,Math.ceil(q*a.length)-1))]:undefined
 return {n:a.length,min:a[0],p50:pick(.5),p95:pick(.95),max:a[a.length-1]}
}
function summarize(){
 const groups={}
 for(const item of report.cases){
  const key=item.sample+':'+item.mode
  groups[key]??=[];groups[key].push(item.clickToEditableMs)
 }
 report.summary={}
 for(const [key,values] of Object.entries(groups)){
  const [sample,mode]=key.split(':'),shape=samples.find(item=>item.key===sample)
  const result=stat(values)
  report.summary[key]={...result,targetP95Ms:shape.targetP95Ms,meetsP95:result.p95!==undefined?result.p95<shape.targetP95Ms:undefined,mode,sample,nodes:shape.nodes,edges:shape.edges}
 }
}

async function nativeLabelHitPoint(frame,wantedLabel){
 return await frame.evaluate(text=>{
  const element=[...document.querySelectorAll('.geDiagramContainer div,.geDiagramContainer text')].find(candidate=>{
   const box=candidate.getBoundingClientRect()
   return candidate.children.length===0&&candidate.textContent===text&&box.width>2&&box.height>2&&box.left>=0&&box.top>=0&&box.right<=innerWidth&&box.bottom<=innerHeight
  })
  if(!element)return
  const box=element.getBoundingClientRect(),ratios=[.5,.3,.7,.2,.8,.1,.9]
  for(const ry of ratios)for(const rx of ratios){
   const x=box.left+box.width*rx,y=box.top+box.height*ry,hit=document.elementFromPoint(x,y)
   if(hit===element)return {x,y,width:box.width,height:box.height,source:'label-dom',ratio:{x:rx,y:ry}}
  }
 },wantedLabel).catch(()=>undefined)
}

async function nativeNodePoint(frame,id){
 return await frame.evaluate(cellId=>{
  const editor=window.flyMindTopicEditor,graph=editor?.graph,container=graph?.container
  if(!graph||!container)return
  const cell=Object.values(graph.getModel().cells).find(candidate=>candidate?.value?.getAttribute?.('fmId')===cellId)
  const state=cell&&graph.view.getState(cell),shapeBox=state?.shape?.node?.getBoundingClientRect?.()
  const pickHitPoint=bounds=>{
   if(!bounds)return {}
   // draw.io edge hit paths often remain center-to-center underneath their
   // terminal nodes. A user can still select the visible node away from those
   // attachment lanes, so probe real interior candidates instead of assuming
   // the geometric center is hittable. Prefer the center when it is clean.
   const ratios=[[.5,.5],[.28,.28],[.72,.28],[.28,.72],[.72,.72],[.5,.28],[.28,.5],[.72,.5],[.5,.72]]
   let fallback
   for(const [rx,ry] of ratios){
    const gx=bounds.x+bounds.width*rx,gy=bounds.y+bounds.height*ry,hit=graph.getCellAt(gx,gy)
    const result={gx,gy,ratio:{x:rx,y:ry},hitMatches:hit===cell,hitFmId:hit?.value?.getAttribute?.('fmId'),hitCellId:hit?.id}
    fallback??=result
    if(hit===cell)return result
   }
   return fallback
  }
  const bounds=cell&&graph.getCellBounds(cell)
  if(!bounds)return
  const hit=pickHitPoint(bounds),toScreen=(gx,gy,box)=>({x:box.left+(gx-bounds.x)/bounds.width*box.width,y:box.top+(gy-bounds.y)/bounds.height*box.height})
  if(shapeBox&&shapeBox.width>0&&shapeBox.height>0){
   const screen=toScreen(hit.gx,hit.gy,shapeBox)
   return {x:screen.x,y:screen.y,width:shapeBox.width,height:shapeBox.height,scrollLeft:container.scrollLeft,scrollTop:container.scrollTop,source:'shape-dom',...hit}
  }
  // mxCellState rectangles are already scaled and translated view coordinates.
  // Do not apply scale/translate a second time; only container scrolling is
  // needed to convert them into iframe viewport coordinates.
  return {x:hit.gx-container.scrollLeft,y:hit.gy-container.scrollTop,width:bounds.width,height:bounds.height,scrollLeft:container.scrollLeft,scrollTop:container.scrollTop,source:'state-bounds',...hit}
 },id).catch(()=>undefined)
}

async function captureActiveXML(page){
 return await page.evaluate(async()=>{
  const active=document.querySelector('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)'),key='task014:'+crypto.randomUUID()
  return await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('XML capture timeout')),10000)
   function receive(event){
    if(event.source!==active?.contentWindow||event.origin!==location.origin||typeof event.data!=='string')return
    try{const data=JSON.parse(event.data);if(data.event==='export'&&data.message?.message===key){clearTimeout(timer);removeEventListener('message',receive);resolve(data.xml)}}catch{}
   }
   addEventListener('message',receive)
   if(!active?.contentWindow)reject(Error('active editor frame missing'))
   else active.contentWindow.postMessage(JSON.stringify({action:'export',format:'xml',message:key}),location.origin)
  })
 })
}

async function measureOpen(page,sample,mode,iteration){
 const selector=`[data-diagram-id="${sample.content.id}"] .workspace-file-open`
 const button=page.locator(selector)
 await button.waitFor({timeout:15000})
 if(dwellMs)await page.waitForTimeout(dwellMs)
 // Cold-open static cost begins with welcome-page warmup before the click.
 // Snapshot completed resources before clearing so that cost remains visible;
 // entries still in flight are observed once after the click and are not duplicated.
 const preclickResources=mode==='cold'?await page.evaluate(()=>performance.getEntriesByType('resource').map(entry=>entry.toJSON())):[]
 await page.evaluate(()=>performance.clearResourceTimings())
 const eventBase=mode==='cold'?0:await page.evaluate(()=>window.__task014ViewportEvents.length)
 await button.evaluate(element=>{element.addEventListener('click',()=>{window.__task014ClickAt=performance.now()},{once:true,capture:true})})
 await button.click()
 const clickAt=await page.evaluate(()=>window.__task014ClickAt)
 if(!Number.isFinite(clickAt)||clickAt<=0)throw Error('click timestamp was not captured')
 const item={sample:sample.key,diagramId:sample.content.id,mode,iteration,nodes:sample.nodes,edges:sample.edges,clickAt:Math.round(clickAt*1000)/1000,...(dwellMs?{dwellMs}:{})}
 report.cases.push(item)
 try{
  // The previously active iframe matches the same selector while Vue is still
  // preparing the new document. Wait for the target activation metric first;
  // otherwise shared sample label text can accidentally prove the stale document.
  await page.waitForFunction(base=>window.__task014ViewportEvents.some((event,index)=>index>=base&&event.name==='activate'),eventBase,{timeout:45000})
  await page.locator('.drawio-viewport[aria-busy="false"]').waitFor({state:'attached',timeout:45000})
  const busySeenAt=await page.evaluate(()=>performance.now())
  const iframe=page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)')
  await iframe.waitFor({timeout:45000})
  const iframeSeenAt=await page.evaluate(()=>performance.now())
  const frame=await (await iframe.elementHandle()).contentFrame()
  if(!frame)throw Error('active editor frame missing')
  const frameSeenAt=await page.evaluate(()=>performance.now())
  item.revealTrace={busySeenMs:Math.round((busySeenAt-clickAt)*10)/10,iframeSeenMs:Math.round((iframeSeenAt-clickAt)*10)/10,frameSeenMs:Math.round((frameSeenAt-clickAt)*10)/10}
  // Start/end nodes are ellipses whose invisible native hit-stroke can overlay
  // the HTML label. Use normal task nodes for the real text-editing proof.
  const labels=sample.content.nodes.filter(node=>node.kind==='task').map(node=>node.label)
  item.labelDiagnostics={initial:await frame.evaluate(known=>{
   const wanted=new Set(known),container=document.querySelector('.geDiagramContainer')
   const rows=[...document.querySelectorAll('.geDiagramContainer div,.geDiagramContainer text')].filter(element=>element.children.length===0&&wanted.has(element.textContent)).slice(0,5).map(element=>{const box=element.getBoundingClientRect();return {text:element.textContent,x:Math.round(box.x*10)/10,y:Math.round(box.y*10)/10,width:Math.round(box.width*10)/10,height:Math.round(box.height*10)/10}})
   return {innerWidth,innerHeight,rows,scrollLeft:container?.scrollLeft,scrollTop:container?.scrollTop,scrollWidth:container?.scrollWidth,scrollHeight:container?.scrollHeight}
  },labels)}
  await frame.waitForFunction(known=>{
   const wanted=new Set(known)
   return [...document.querySelectorAll('.geDiagramContainer div,.geDiagramContainer text')].some(element=>{
    const box=element.getBoundingClientRect()
    return element.children.length===0&&wanted.has(element.textContent)&&box.width>2&&box.height>2&&box.left>=0&&box.top>=0&&box.right<=innerWidth&&box.bottom<=innerHeight
   })
  },labels,{timeout:45000})
  const label=await frame.evaluate(known=>{
   const wanted=new Set(known)
   return [...document.querySelectorAll('.geDiagramContainer div,.geDiagramContainer text')].find(element=>{
    const box=element.getBoundingClientRect()
    return element.children.length===0&&wanted.has(element.textContent)&&box.width>2&&box.height>2&&box.left>=0&&box.top>=0&&box.right<=innerWidth&&box.bottom<=innerHeight
   })?.textContent
  },labels)
  if(!label)throw Error('no visible business label found')
  item.visibleLabel=label
  const labelVisibleAt=await page.evaluate(()=>performance.now())
  const labelPoint=await frame.evaluate(known=>{
   const wanted=new Set(known),element=[...document.querySelectorAll('.geDiagramContainer div,.geDiagramContainer text')].find(element=>{
    const box=element.getBoundingClientRect()
    return element.children.length===0&&wanted.has(element.textContent)&&box.width>2&&box.height>2&&box.left>=0&&box.top>=0&&box.right<=innerWidth&&box.bottom<=innerHeight
   })
   if(!element)return undefined
   const box=element.getBoundingClientRect()
   return {x:box.left+box.width/2,y:box.top+box.height/2,width:box.width,height:box.height}
  },labels)
  const proofNode=sample.content.nodes.find(node=>node.kind==='task'&&node.label===label)
  // Tiny fitted labels expose only their glyph bounds (often 3–4 px high),
  // whose center is not necessarily the native node's vertical center. Use the
  // real model geometry to aim the physical mouse at the node body; the input
  // itself still goes through Chromium/draw.io rather than a direct API call.
  const modelPoint=proofNode?await nativeNodePoint(frame,proofNode.id):undefined
  const labelHitPoint=await nativeLabelHitPoint(frame,label)
  const point=labelHitPoint??modelPoint??labelPoint
  if(modelPoint)item.labelDiagnostics.modelPoint=modelPoint
  if(labelHitPoint)item.labelDiagnostics.labelHitPoint=labelHitPoint
  item.labelDiagnostics.structure=await frame.evaluate(wantedLabel=>{
   const element=[...document.querySelectorAll('.geDiagramContainer text')].find(candidate=>candidate.children.length===0&&candidate.textContent===wantedLabel)
   if(!element)return
   const chain=[]
   for(let node=element,depth=0;node&&depth<6;node=node.parentElement,depth++){
    const box=node.getBoundingClientRect?.()
    chain.push({tag:node.tagName,childTags:[...node.children].map(child=>child.tagName).slice(0,8),x:box?.x,y:box?.y,width:box?.width,height:box?.height,outer:depth<2?node.outerHTML.slice(0,500):undefined})
   }
   return chain
  },label).catch(()=>undefined)
  const iframeBox=await iframe.boundingBox()
  if(!point||!iframeBox)throw Error('visible label point unavailable')
  item.labelDiagnostics.visible={point,scrollLeft:await frame.evaluate(()=>document.querySelector('.geDiagramContainer')?.scrollLeft),scrollTop:await frame.evaluate(()=>document.querySelector('.geDiagramContainer')?.scrollTop)}
  item.labelDiagnostics.hit=await frame.evaluate(({x,y})=>{
   const element=document.elementFromPoint(x,y),box=element?.getBoundingClientRect?.()
   return element?{tag:element.tagName,className:String(element.getAttribute('class')??''),x:box?.x,y:box?.y,width:box?.width,height:box?.height,outer:element.outerHTML.slice(0,400),parentTag:element.parentElement?.tagName}:undefined
  },point).catch(error=>({error:String(error?.message??error)}))
  // A real coordinate double-click may land on draw.io's invisible hit-stroke
  // above the tiny HTML label; that hit shape is part of the same editable node.
  await page.mouse.dblclick(iframeBox.x+point.x,iframeBox.y+point.y)
  const doubleClickAt=await page.evaluate(()=>performance.now())
  await frame.locator('.mxCellEditor:visible').first().waitFor({timeout:10000})
  const editableAt=await page.evaluate(()=>performance.now())
  item.clickToEditableMs=Math.round((editableAt-clickAt)*10)/10
  await page.keyboard.press('Escape')
  await page.waitForTimeout(80)
  // Selection/drag proof is also deliberately after the editable timestamp.
  // It verifies that the same visible business node is not just painted but is
  // selectable and movable in the real native input path.
  const shouldProveDrag=unprovenDragSamples.has(sample.key)
  const dragNode=shouldProveDrag?proofNode:undefined
  const beforeDrag=dragNode?geometryXY(sample.xml,dragNode.id):undefined
  // Opening and closing the native text editor can scroll the node into view.
  // Recompute the physical target after Escape rather than reusing stale
  // pre-edit scroll coordinates.
  const dragPoint=dragNode?(await nativeLabelHitPoint(frame,label)??await nativeNodePoint(frame,dragNode.id)):undefined
  if(dragNode&&beforeDrag&&dragPoint){
   const sx=iframeBox.x+dragPoint.x,sy=iframeBox.y+dragPoint.y
   await page.mouse.move(sx,sy)
   await page.mouse.down()
   await page.mouse.move(sx+28,sy+22,{steps:6})
   await page.mouse.up()
   await page.waitForTimeout(120)
   item.dragProof={nodeId:dragNode.id,before:beforeDrag,screenDelta:{x:28,y:22}}
  }else item.dragProof=shouldProveDrag?{error:'drag target unavailable',nodeId:dragNode?.id}:{skipped:'already proven for this sample'}
  // Correct-document proof is intentionally after the editable timestamp.
  const xml=await captureActiveXML(page)
  item.correctDocument=xml.includes(`fmDocumentId="${sample.content.id}"`)
  if(!item.correctDocument)throw Error('active XML document identity mismatch')
  if(item.dragProof?.nodeId&&item.dragProof.before){
   const after=geometryXY(xml,item.dragProof.nodeId)
   item.dragProof.after=after
   if(after)item.dragProof.delta={x:Math.round((after.x-item.dragProof.before.x)*100)/100,y:Math.round((after.y-item.dragProof.before.y)*100)/100}
   item.dragProof.moved=!!after&&(Math.abs(after.x-item.dragProof.before.x)>1||Math.abs(after.y-item.dragProof.before.y)>1)
   if(!item.dragProof.moved)throw Error('visible node was not draggable in the native canvas')
   unprovenDragSamples.delete(sample.key)
   // The mutation was only input-path proof, not fixture churn. Undo it through
   // the same native model after capture, then require autosave quiescence so
   // later iterations still open the exact 20/25 or 300/450 seeded shape.
   item.dragProof.restored=await frame.evaluate(id=>{
    const graph=window.flyMindTopicEditor?.graph
    if(!graph)return false
    graph.undoManager?.undo()
    const cell=Object.values(graph.getModel().cells).find(candidate=>candidate?.value?.getAttribute?.('fmId')===id)
    return !!cell
   },item.dragProof.nodeId).catch(()=>false)
   if(!item.dragProof.restored)throw Error('drag proof cleanup could not access the native undo manager')
   // Do not let the proof's intentional document mutation contaminate the next
   // open measurement. The drag must also survive the normal autosave path;
   // wait for dirty/saving and then the committed ready state before switching.
   await page.locator('.studio-save-state[data-status="dirty"],.studio-save-state[data-status="saving"]').first().waitFor({timeout:5000})
   await page.locator('.studio-save-state[data-status="ready"]').first().waitFor({timeout:10000})
   item.dragProof.autosaveReady=true
  }
  item.frameRuntime=await frame.evaluate(()=>{
   const now=performance.now()
   const rows=performance.getEntriesByType('resource').filter(entry=>entry.name.includes('/drawio/')||entry.name.includes('/runtime-assets/fonts/')).map(entry=>({path:new URL(entry.name).pathname+new URL(entry.name).search,startMs:Math.round((entry.startTime-now)*10)/10,endMs:Math.round((entry.responseEnd-now)*10)/10,durationMs:Math.round(entry.duration*10)/10,transferSize:entry.transferSize,encodedBodySize:entry.encodedBodySize,decodedBodySize:entry.decodedBodySize,initiatorType:entry.initiatorType}))
   const longTasks=(window.__task014LongTasks??[]).map(entry=>({startMs:Math.round((entry.startTime-now)*10)/10,durationMs:Math.round(entry.duration*10)/10,name:entry.name}))
   return {fontStatus:document.fonts?.status,fontFaceCount:document.fonts?.size,resources:rows,longTasks}
  }).catch(error=>({error:String(error?.message??error),resources:[]}))
  item.compatibilityScriptResources=(item.frameRuntime.resources??[]).filter(entry=>/shapes-14-6-5\.min\.js|stencils\.min\.js|extensions\.min\.js/.test(entry.path)).map(entry=>entry.path)
  if(item.compatibilityScriptResources.length)throw Error('core native document eagerly loaded optional drawio compatibility scripts')
  const [events,resources,hostCounts,parentLongTasks]=await page.evaluate(base=>{
   const now=performance.now()
   const resource=performance.getEntriesByType('resource').map(entry=>({name:entry.name,initiatorType:entry.initiatorType,startTime:entry.startTime,responseEnd:entry.responseEnd,duration:entry.duration,transferSize:entry.transferSize,encodedBodySize:entry.encodedBodySize,decodedBodySize:entry.decodedBodySize}))
   const longTasks=(window.__task014LongTasks??[]).map(entry=>({startMs:Math.round((entry.startTime-now)*10)/10,durationMs:Math.round(entry.duration*10)/10,name:entry.name}))
   return [window.__task014ViewportEvents.slice(base),resource,{iframes:document.querySelectorAll('iframe.drawio-host').length,slots:document.querySelectorAll('.drawio-viewport-slot').length},longTasks]
  },eventBase)
  item.parentLongTasks=parentLongTasks.filter(entry=>entry.durationMs>=50).slice(-30)
  const expectedPrefix='/cloud-api/teams/team-a/studio-api'
  const relevant=resources.filter(entry=>{
   try{const url=new URL(entry.name);return url.pathname===expectedPrefix+'/health'||url.pathname===expectedPrefix+'/native/diagrams/'+sample.content.id}catch{return false}
  })
  const dataStart=relevant.length?Math.min(...relevant.map(entry=>entry.startTime)):undefined
  const dataEnd=relevant.length?Math.max(...relevant.map(entry=>entry.responseEnd)):undefined
  const prepare=events.find(event=>event.name==='prepare-start'&&event.at>=clickAt-2)
  const engineKey=prepare?.engineKey
  const engineEvents=engineKey?events.filter(event=>event.engineKey===engineKey):[]
  const targetEvents=prepare?engineEvents.filter(event=>event.sessionKey===prepare.sessionKey):[]
  const targetLoad=targetEvents.find(event=>event.name==='host-phase'&&event.phase==='load')
  const targetReady=targetEvents.find(event=>event.name==='host-ready')
  const activate=targetEvents.find(event=>event.name==='activate')
  const firstConfigure=engineEvents.find(event=>event.name==='host-phase'&&event.phase==='configure')
  const firstInit=engineEvents.find(event=>event.name==='host-phase'&&event.phase==='init')
  const firstLoad=engineEvents.find(event=>event.name==='host-phase'&&event.phase==='load'&&(!prepare||event.sessionKey!==prepare.sessionKey))
  const warmReady=engineEvents.find(event=>event.name==='host-ready'&&(!prepare||event.sessionKey!==prepare.sessionKey))
  const round=value=>value===undefined||!Number.isFinite(value)?undefined:Math.round(value*10)/10
  item.network={entries:relevant.map(entry=>({path:new URL(entry.name).pathname,startMs:round(entry.startTime-clickAt),responseEndMs:round(entry.responseEnd-clickAt),durationMs:round(entry.duration),transferSize:entry.transferSize,encodedBodySize:entry.encodedBodySize,initiatorType:entry.initiatorType}))}
  const timedResources=[...preclickResources,...resources]
  const resourceRows=timedResources.map(entry=>{let path='';try{path=new URL(entry.name).pathname+new URL(entry.name).search}catch{path=entry.name}return {path,startMs:round(entry.startTime-clickAt),responseEndMs:round(entry.responseEnd-clickAt),durationMs:round(entry.duration),transferSize:entry.transferSize,encodedBodySize:entry.encodedBodySize,initiatorType:entry.initiatorType}})
  const resourceClass=row=>row.path.includes('/runtime-assets/fonts/')?'font':row.path.includes('/drawio/')?'drawio':row.path.includes('/assets/')?'spa':'other'
  const resourceGroup=kind=>{const rows=resourceRows.filter(row=>resourceClass(row)===kind);return {count:rows.length,transferBytes:rows.reduce((sum,row)=>sum+(row.transferSize||0),0),encodedBytes:rows.reduce((sum,row)=>sum+(row.encodedBodySize||0),0),latestResponseEndMs:rows.length?round(Math.max(...rows.map(row=>row.responseEndMs??0))):undefined}}
  const allResources={count:resourceRows.length,transferBytes:resourceRows.reduce((sum,row)=>sum+(row.transferSize||0),0),encodedBytes:resourceRows.reduce((sum,row)=>sum+(row.encodedBodySize||0),0),latestResponseEndMs:resourceRows.length?round(Math.max(...resourceRows.map(row=>row.responseEndMs??0))):undefined}
  const apiPaths=new Set(relevant.map(entry=>{try{return new URL(entry.name).pathname+new URL(entry.name).search}catch{return ''}}))
  item.resources={summary:{all:allResources,font:resourceGroup('font'),drawio:resourceGroup('drawio'),spa:resourceGroup('spa')},largest:resourceRows.filter(row=>!apiPaths.has(row.path)).sort((a,b)=>(b.transferSize||0)-(a.transferSize||0)).slice(0,12)}
  item.viewportEvents=events.filter(event=>event.at>=clickAt-2000&&event.at<=editableAt+100).map(event=>({name:event.name,sessionKey:event.sessionKey,engineKey:event.engineKey,phase:event.phase,reused:event.reused,warm:event.warm,adopted:event.adopted,slots:event.slots,atMs:round(event.at-clickAt)}))
  item.counts=hostCounts
  item.segments={
   clickToDataStartMs:round(dataStart-clickAt),
   dataFetchMs:round(dataEnd!==undefined&&dataStart!==undefined?dataEnd-dataStart:undefined),
   clickToDataDoneMs:round(dataEnd!==undefined?dataEnd-clickAt:undefined),
   dataDoneToPrepareMs:round(dataEnd!==undefined&&prepare?prepare.at-dataEnd:undefined),
   clickToPrepareMs:round(prepare?prepare.at-clickAt:undefined),
   prepareToTargetLoadMs:round(prepare&&targetLoad?targetLoad.at-prepare.at:undefined),
   adoptedWarmEngine:prepare?.adopted===true,
   configureToInitMs:round(firstConfigure&&firstInit?Math.max(0,Math.min(firstInit.at,editableAt)-Math.max(firstConfigure.at,clickAt)):undefined),
   initToTargetLoadMs:round(firstInit&&targetLoad?Math.max(0,Math.min(targetLoad.at,editableAt)-Math.max(firstInit.at,clickAt)):undefined),
   initToFirstLoadMs:round(firstInit&&firstLoad?Math.max(0,Math.min(firstLoad.at,editableAt)-Math.max(firstInit.at,clickAt)):undefined),
   warmEngineLoadWaitMs:round(firstLoad&&warmReady?Math.max(0,Math.min(warmReady.at,editableAt)-Math.max(firstLoad.at,clickAt)):undefined),
   targetDocumentLoadMs:round(targetLoad&&targetReady?targetReady.at-targetLoad.at:undefined),
   clickToHostReadyMs:round(targetReady?targetReady.at-clickAt:undefined),
   hostReadyToLabelMs:round(targetReady?labelVisibleAt-targetReady.at:undefined),
   doubleClickToEditorMs:round(doubleClickAt?editableAt-doubleClickAt:undefined),
   hostReadyToEditableMs:round(targetReady?editableAt-targetReady.at:undefined),
   activateToEditableMs:round(activate?editableAt-activate.at:undefined)
  }
  item.instrumentation=prepare?'viewport-events':'missing-prepare-event'
 }catch(error){
  item.error=error?.stack||String(error)
  await page.screenshot({path:join(output,`opening-${item.mode}-${item.sample}-${item.iteration}-failure.png`)}).catch(()=>{})
  throw error
 }
}

async function prepareCompatibilityCancellationDocument(){
 const base='/cloud-api/teams/team-a/studio-api/native/diagrams/'+encodeURIComponent(complex.id)
 const current=await api(base)
 if(!current.ok)throw Error('cancellation fixture read failed: '+current.status)
 const xml=current.value.document.rendering.engine.xml
 if(!xml.includes('style="'))throw Error('cancellation fixture has no editable style attribute')
 const advanced=xml.replace('style="','style="shape=mxgraph.aws4.ec2;')
 if(advanced===xml)throw Error('cancellation fixture compatibility mutation did not apply')
 const saved=await api(base+'/editor-save',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-FlyMind-DataRoot-Id':fixtureDataRootId},body:{xml:advanced,expectedRevision:current.value.revision,requestId:'task014-compat-cancellation'}})
 if(!saved.ok)throw Error('cancellation fixture compatibility save failed: '+saved.status+' '+JSON.stringify(saved.value))
 complex.xml=advanced
 report.compatibilityCancellationFixture={xmlBytes:Buffer.byteLength(advanced),revision:saved.value.revision,shape:'mxgraph.aws4.ec2'}
}

async function cancellationSmoke(page){
 const eventBase=await page.evaluate(()=>window.__task014ViewportEvents.length)
 const requests=[]
 const requestListener=request=>{
  try{
   const url=new URL(request.url()),match=url.pathname.match(/\/native\/diagrams\/([^/]+)$/)
   if(match&&request.method()==='GET')requests.push({id:decodeURIComponent(match[1]),at:Date.now()})
  }catch{}
 }
 let intercepted=0
 await page.route('**/cloud-api/teams/team-a/studio-api/native/diagrams/'+complex.id,async route=>{
  intercepted++
  if(intercepted===1)await new Promise(resolve=>setTimeout(resolve,350))
  await route.continue()
 })
 page.on('request',requestListener)
 try{
  await page.locator(`[data-diagram-id="${complex.id}"] .workspace-file-open`).click()
  const requestDeadline=Date.now()+2500
  while(!requests.some(entry=>entry.id===complex.id)&&Date.now()<requestDeadline)await page.waitForTimeout(20)
  const complexRequestStarted=requests.some(entry=>entry.id===complex.id)
  // Cancel while the first diagram GET is still in flight. This is the part of
  // rapid switching that the application controls directly: abort/ignore the
  // stale response and keep the still-open original session instead of
  // rebuilding it with a redundant fetch. Once draw.io is synchronously parsing
  // a large document, parent-page input is necessarily queued behind the same
  // renderer main thread, so a physical mid-parse click is not a useful
  // cancellation oracle.
  await page.locator(`[data-diagram-id="${small.id}"] .workspace-file-open`).click()
  await page.locator('.drawio-viewport[aria-busy="false"]').waitFor({state:'attached',timeout:15000})
  await page.waitForTimeout(650)
  const xml=await captureActiveXML(page),identity=documentIdentity(xml)
  const counts={
   complex:requests.filter(entry=>entry.id===complex.id).length,
   small:requests.filter(entry=>entry.id===small.id).length
  }
  const state=await page.evaluate(()=>({slots:document.querySelectorAll('.drawio-viewport-slot').length,iframes:document.querySelectorAll('iframe.drawio-host').length,busy:document.querySelector('.drawio-viewport')?.getAttribute('aria-busy'),statuses:[...document.querySelectorAll('.studio-save-state')].map(element=>element.getAttribute('data-status'))}))
  const events=await page.evaluate(base=>window.__task014ViewportEvents.slice(base),eventBase)
  report.cancellation={
   scenario:'small active → delayed complex open → cancel during in-flight GET back to still-open small',
   complexRequestStarted,
   interceptedComplexRequests:intercepted,
   requestCounts:counts,
   cancelledMetric:events.some(event=>event.name==='prepare-cancelled'),
   activationCount:events.filter(event=>event.name==='activate').length,
   finalIdentity:identity,
   state,
   events:events.map(event=>({name:event.name,phase:event.phase,sessionKey:event.sessionKey,engineKey:event.engineKey,atMs:event.at}))
  }
  const failures=[]
  if(!complexRequestStarted)failures.push('complex request did not start before cancellation')
  if(counts.complex!==1)failures.push('complex GET count should remain exactly one, got '+counts.complex)
  if(counts.small!==0)failures.push('cancel-back to the still-open small document caused an unintended refetch')
  if(identity!==small.id)failures.push('final active identity is '+identity+' rather than '+small.id)
  if(report.cancellation.activationCount!==0)failures.push('stale complex candidate activated before cancellation completed')
  if(state.slots>2||state.iframes>2)failures.push('viewport slot/iframe bound exceeded')
  if(failures.length)throw Error('cancellation smoke failed: '+failures.join('; '))

  // Second, deterministic post-prepare cancellation: the complex candidate has
  // already been adopted by a viewport slot when the user clicks back. This
  // fixture intentionally references one mxgraph compatibility shape and the
  // first lazy compatibility bundle response is delayed. That creates a real,
  // non-blocking preparation window without freezing the renderer main thread;
  // a physical click can therefore exercise the same cancellation path a user
  // input takes before synchronous XML parsing starts.
  const compatibilityScriptRoute='**/drawio/v31.5.3-fm1/js/shapes-14-6-5.min.js'
  await page.route(compatibilityScriptRoute,async route=>{
   await new Promise(resolve=>setTimeout(resolve,700))
   await route.continue()
  })
  const prepareEventBase=await page.evaluate(()=>window.__task014ViewportEvents.length),requestBase=requests.length
  await page.locator(`[data-diagram-id="${complex.id}"] .workspace-file-open`).click()
  await page.waitForFunction(base=>window.__task014ViewportEvents.slice(base).some(event=>event.name==='prepare-start'),prepareEventBase,{timeout:10000})
  await page.locator(`[data-diagram-id="${small.id}"] .workspace-file-open`).click()
  await page.locator('.drawio-viewport[aria-busy="false"]').waitFor({state:'attached',timeout:15000})
  await page.waitForTimeout(650)
  const afterPrepareXML=await captureActiveXML(page),afterPrepareIdentity=documentIdentity(afterPrepareXML)
  const afterPrepareEvents=await page.evaluate(base=>window.__task014ViewportEvents.slice(base),prepareEventBase)
  const afterPrepareRequests=requests.slice(requestBase),afterPrepareCounts={
   complex:afterPrepareRequests.filter(entry=>entry.id===complex.id).length,
   small:afterPrepareRequests.filter(entry=>entry.id===small.id).length
  }
  const afterPrepareState=await page.evaluate(()=>({slots:document.querySelectorAll('.drawio-viewport-slot').length,iframes:document.querySelectorAll('iframe.drawio-host').length,busy:document.querySelector('.drawio-viewport')?.getAttribute('aria-busy'),statuses:[...document.querySelectorAll('.studio-save-state')].map(element=>element.getAttribute('data-status'))}))
  report.cancellation.afterPrepare={
   scenario:'small active → complex preparation started → cancel back to still-open small',
   requestCounts:afterPrepareCounts,
   cancelledMetric:afterPrepareEvents.some(event=>event.name==='prepare-cancelled'),
   activationCount:afterPrepareEvents.filter(event=>event.name==='activate').length,
   finalIdentity:afterPrepareIdentity,
   state:afterPrepareState,
   events:afterPrepareEvents.map(event=>({name:event.name,phase:event.phase,sessionKey:event.sessionKey,engineKey:event.engineKey,atMs:event.at}))
  }
  const afterPrepareFailures=[]
  if(afterPrepareCounts.complex!==1)afterPrepareFailures.push('post-prepare complex GET count should be exactly one, got '+afterPrepareCounts.complex)
  if(afterPrepareCounts.small!==0)afterPrepareFailures.push('post-prepare cancel-back caused an unintended small refetch')
  if(afterPrepareIdentity!==small.id)afterPrepareFailures.push('post-prepare final active identity is '+afterPrepareIdentity+' rather than '+small.id)
  if(!report.cancellation.afterPrepare.cancelledMetric)afterPrepareFailures.push('prepare-cancelled viewport metric was not emitted')
  if(report.cancellation.afterPrepare.activationCount!==0)afterPrepareFailures.push('stale complex candidate activated after prepare-start cancellation')
  if(afterPrepareState.slots>2||afterPrepareState.iframes>2)afterPrepareFailures.push('post-prepare viewport slot/iframe bound exceeded')
  if(afterPrepareFailures.length)throw Error('post-prepare cancellation smoke failed: '+afterPrepareFailures.join('; '))
  report.cancellation.afterPrepare.ok=true
  report.cancellation.ok=true
 }catch(error){
  const debug=await page.evaluate(base=>({events:window.__task014ViewportEvents.slice(base),clicks:window.__task014Clicks??[],html:document.querySelector('.drawio-viewport')?.outerHTML.slice(0,1000),saveStates:[...document.querySelectorAll('.studio-save-state')].map(element=>element.textContent),items:[...document.querySelectorAll('[data-diagram-id]')].map(element=>({id:element.getAttribute('data-diagram-id'),className:element.className}))}),eventBase).catch(evaluateError=>({evaluateError:String(evaluateError)}))
  report.cancellation={...(report.cancellation??{}),scenario:'small active → delayed complex open → cancel during in-flight GET back to still-open small',error:error?.stack||String(error),debug}
  await page.screenshot({path:join(output,'opening-cancellation-failure.png')}).catch(()=>{})
  throw error
 }finally{
  page.off('request',requestListener)
  await page.unroute('**/cloud-api/teams/team-a/studio-api/native/diagrams/'+complex.id).catch(()=>{})
  await page.unroute('**/drawio/v31.5.3-fm1/js/shapes-14-6-5.min.js').catch(()=>{})
 }
}

try{
 await mkdir(output,{recursive:true})
 await readFile(join(spaRoot,'index.html'))
 if(remoteServerOrigin){
  // cgroup acceptance runs the production-shaped compiled fixture in the
  // measured stack and this browser driver in the separate client tree.
  origin=remoteServerOrigin
  report.scope+='; production-shaped fixture server supplied externally'
 }else{
  const controlPlaneURL=await listen(authority)
  server=createServer();origin=await listen(server)
  cloud=createCloudHTTP({controlPlaneURL,publicOrigin:origin,cloudDataRoot:join(root,'data'),allowInsecureLoopback:true,spaRoot,collaborationIntervalMs:150})
  server.on('request',cloud.app)
 }
 stage='seed';await seed();await memoryAt('after-seed-before-browser')
 for(let cold=1;cold<=coldIterations;cold++){
  stage='cold-small-'+cold
  let session=await launchSession();activeSession=session
  try{
   await login(session.page)
   await measureOpen(session.page,samples[0],'cold',cold)
   await memoryAt('after-cold-small-'+cold)
   if(cold===1){
    stage='warm-hot-sequence'
    await session.page.waitForFunction(()=>document.querySelectorAll('.drawio-viewport-slot:not(.drawio-viewport-active) .drawio-host-surface[aria-busy="false"]').length>=1,undefined,{timeout:45000})
    for(let iteration=1;iteration<=iterations;iteration++){
     await measureOpen(session.page,samples[1],'warm',iteration)
     await measureOpen(session.page,samples[0],'warm',iteration)
    }
    await memoryAt('after-warm-hot-sequence')
   }
  }finally{await closeSession(session);activeSession=undefined}
  stage='cold-complex-'+cold
  session=await launchSession();activeSession=session
  try{
   await login(session.page)
   await measureOpen(session.page,samples[1],'cold',cold)
   await memoryAt('after-cold-complex-'+cold)
  }finally{await closeSession(session);activeSession=undefined}
 }
 // Keep all performance samples free of compatibility shapes. Only after the
 // timed cases are complete, mutate the isolated complex fixture through the
 // real editor-save contract so cancellation can cover the lazy compatibility
 // preparation window as well as the ordinary in-flight GET window.
 stage='cancellation-fixture';await prepareCompatibilityCancellationDocument()
 stage='cancellation-smoke'
 const cancellationSession=await launchSession();activeSession=cancellationSession
 try{
  await login(cancellationSession.page)
  await cancellationSession.page.locator(`[data-diagram-id="${small.id}"] .workspace-file-open`).click()
  await cancellationSession.page.locator('.drawio-viewport[aria-busy="false"]').waitFor({state:'attached',timeout:15000})
  const activeDeadline=Date.now()+15000
  while(documentIdentity(await captureActiveXML(cancellationSession.page))!==small.id&&Date.now()<activeDeadline)await cancellationSession.page.waitForTimeout(100)
  if(documentIdentity(await captureActiveXML(cancellationSession.page))!==small.id)throw Error('cancellation baseline did not open the small document')
  await cancellationSmoke(cancellationSession.page)
  await memoryAt('after-cancellation-smoke')
 }finally{await closeSession(cancellationSession);activeSession=undefined}
 summarize()
 const failures=report.cases.filter(item=>item.error)
 assert.deepEqual(report.external,[],'external browser requests must be empty')
 assert.equal(failures.length,0,'opening case failures')
 report.ok=true
}catch(error){
 report.stage=stage;report.error=error?.stack||String(error);process.exitCode=1
 if(activeSession?.page)await activeSession.page.screenshot({path:join(output,'task-014-opening-failure.png')}).catch(()=>{})
}finally{
 await closeSession(activeSession)
 await cloud?.close().catch(()=>{})
 await stop(server);await stop(authority)
 assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep)&&root.includes('flymind-task-014-'))
 await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})
 report.finishedAt=new Date().toISOString()
 await mkdir(output,{recursive:true})
 await writeFile(join(output,'opening-performance-report.json'),JSON.stringify(report,null,2))
 console.log(JSON.stringify({ok:report.ok,error:report.error,summary:report.summary,seeding:report.seeding,cases:report.cases.map(({sample,mode,iteration,clickToEditableMs,segments,error})=>({sample,mode,iteration,clickToEditableMs,segments,error}))},null,2))
 console.log('OPENING-PERFORMANCE-RESULT '+JSON.stringify({ok:report.ok??false,error:typeof report.error==='string'?report.error.split('\n')[0]:undefined,summary:report.summary}))
}
