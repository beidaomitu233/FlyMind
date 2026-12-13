// TASK-014 memory acceptance driver: idle 10min + continuous editing 30min +
// 5 concurrent exports against an ALREADY RUNNING isolated fixture server.
// The server process tree is measured separately (stack cgroup); this driver
// plus its interactive browser is the user-side equivalent (client cgroup).
// Never touches production services or user workspaces.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {launchHiddenBrowser} from '../../server/rendering/hidden-browser.ts'
import {resolveRuntimeAssets} from '../../server/rendering/assets.ts'

const args=process.argv.slice(2)
const opt=(name,fallback)=>{const i=args.indexOf('--'+name);return i>=0&&i+1<args.length?args[i+1]:fallback}
const origin=process.env.TASK014_SERVER_ORIGIN??opt('server',undefined)
if(!origin)throw Error('TASK014_SERVER_ORIGIN or --server required')
const token='task014_fixture_abcdefghijklmnopqrstuvwxyz_0123456789'
const authMode=process.env.TASK014_AUTH_MODE??'fixture'
if(!['fixture','real-control-plane'].includes(authMode))throw Error('TASK014_AUTH_MODE must be fixture or real-control-plane')
let authToken=token,authUserId='tester',teamId='team-a',loginPhone='tester',loginPassword='fixture-password'
const output=resolve(process.env.FLYMIND_PROBE_OUTPUT??opt('out',join('output','playwright','task-014','memory')))
const idleMinutes=Math.max(1,Number(opt('idle-minutes',process.env.TASK014_IDLE_MINUTES??10))||10)
const editMinutes=Math.max(1,Number(opt('edit-minutes',process.env.TASK014_EDIT_MINUTES??30))||30)
const quick=process.env.TASK014_SCENARIO==='quick'
const report={startedAt:new Date().toISOString(),scope:'isolated loopback fixture; driver+browser is user-side, memory evidence is external cgroup',config:{idleMinutes,editMinutes,authMode,restartOracle:'cloud health has no runtime instance; the orchestrator verifies the exact server PID instead'},origin,phases:[],errors:[],external:[],ok:false}
const emit=(phase,event,data)=>{const row={at:new Date().toISOString(),phase,event,...data};report.phases.push(row);console.log('SCENARIO '+JSON.stringify(row))}

function gridContent(id,title,cols,rows,edgeTarget){
 const nodes=[],edges=[]
 for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
  const node=`n${r}_${c}`
  nodes.push({id:node,kind:r===0&&c===0?'start':r===rows-1&&c===cols-1?'end':'task',label:r===0&&c===0?'性能入口':r===rows-1&&c===cols-1?'性能完成':`性能节点${String(r*cols+c).padStart(3,'0')}`})
 }
 for(let r=0;r<rows;r++)for(let c=0;c<cols-1;c++)edges.push({id:`h${r}_${c}`,source:`n${r}_${c}`,target:`n${r}_${c+1}`})
 for(let r=0;r<rows-1&&edges.length<edgeTarget;r++)for(let c=0;c<cols&&edges.length<edgeTarget;c++)edges.push({id:`v${r}_${c}`,source:`n${r}_${c}`,target:`n${r+1}_${c}`})
 return {schemaVersion:1,id,title,kind:'flowchart',nodes,edges,lanes:[],phases:[],groups:[]}
}
const small=gridContent('task014-mem-small','TASK014内存小图',5,4,25)

async function api(path,{method='GET',body,headers={}}={}){
 const response=await fetch(origin+path,{method,headers:{Authorization:'Bearer '+authToken,'X-FlyMind-User-Id':authUserId,...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
 let value;try{value=await response.json()}catch{value=undefined}
 return {status:response.status,ok:response.ok,value,headers:response.headers}
}

let base='/cloud-api/teams/team-a/studio-api'
async function authenticateRealControlPlane(){
 report.scope='isolated full loopback application+gateway+Java control-plane measurement; MySQL/Redis external dependencies are recorded outside the 1 GiB product budget'
 // Exercise the production account path rather than injecting a fixture identity.
 // The application strips the session token from its JSON login contract and
 // correctly places it in the HttpOnly cookie; this isolated driver copies that
 // exact cookie value only to authenticate its out-of-browser measurement API calls.
 loginPhone=process.env.TASK014_PHONE??('138'+String(Date.now()).slice(-8))
 loginPassword=process.env.TASK014_PASSWORD??'task014-real-memory-password'
 const response=await fetch(origin+'/cloud-api/auth/register',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({phone:loginPhone,password:loginPassword})})
 const value=await response.json().catch(()=>undefined)
 if(!response.ok||value?.code!==200||typeof value.data?.user?.id!=='string')throw Error('real control-plane registration failed: '+response.status+' '+JSON.stringify(value).slice(0,240))
 const setCookie=response.headers.get('set-cookie')??''
 const session=/(?:^|,\s*)fm_cloud_session=([^;,\s]+)/.exec(setCookie)?.[1]
 if(!session)throw Error('real control-plane registration did not set the expected session cookie')
 authToken=session;authUserId=value.data.user.id
 const me=await api('/cloud-api/auth/me')
 const team=me.value?.data?.teams?.[0]
 if(!me.ok||typeof team?.id!=='string')throw Error('real control-plane auth/me did not return a team: '+me.status)
 teamId=team.id
 base='/cloud-api/teams/'+encodeURIComponent(teamId)+'/studio-api'
 return {userId:authUserId,teamId}
}
async function seed(){
 const health=await api(base+'/health')
 if(!health.ok||!health.value?.dataRootId)throw Error('server health failed: '+health.status)
 const existing=await api(base+'/native/diagrams/'+encodeURIComponent(small.id))
 if(existing.ok)return {record:existing.value,dataRootId:health.value.dataRootId,instanceId:health.value.runtime?.instanceId}
 const created=await api(base+'/native/diagrams',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-FlyMind-DataRoot-Id':health.value.dataRootId},body:{content:small,requestId:'task014-mem-seed'}})
 if(!created.ok)throw Error('seed failed: '+created.status+' '+JSON.stringify(created.value).slice(0,200))
 return {record:created.value,dataRootId:health.value.dataRootId,instanceId:health.value.runtime?.instanceId}
}

try{
 await mkdir(output,{recursive:true})
 const identity=authMode==='real-control-plane'?await authenticateRealControlPlane():undefined
 if(identity)emit('setup','authenticated-real-control-plane',identity)
 const seeded=await seed()
 emit('setup','seeded',{diagramId:seeded.record.id??small.id,revision:seeded.record.revision,instanceId:seeded.instanceId})
 const owned=await launchHiddenBrowser(resolveRuntimeAssets().browserExecutable)
 const context=await owned.browser.newContext({viewport:{width:1440,height:950},serviceWorkers:'block'})
 const page=await context.newPage()
 page.setDefaultTimeout(15000)
 page.on('pageerror',error=>report.errors.push({stage:'browser',message:error.message}))
 await context.route('**/*',route=>{
  const url=route.request().url()
  if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue()
  report.external.push(url);return route.abort()
 })
 await context.addInitScript(key=>{
  window.localStorage.setItem('flymind.onboarding.v1:'+key,JSON.stringify({seen:true,step:'create',steps:{create:'skipped',connect:'skipped',alternate:'skipped',team:'skipped'}}))
 },JSON.stringify([authUserId,teamId]))

 await page.goto(origin+'/#/cloud?team='+encodeURIComponent(teamId))
 await page.getByLabel('手机号',{exact:true}).fill(loginPhone)
 await page.getByLabel('密码',{exact:true}).fill(loginPassword)
 await page.getByRole('button',{name:'登录',exact:true}).click()
 await page.locator('.workspace-header').waitFor({timeout:45000})
 const openButton=page.locator(`[data-diagram-id="${small.id}"] .workspace-file-open`)
 await openButton.waitFor({timeout:15000})
 await openButton.click()
 await page.locator('.drawio-viewport[aria-busy="false"]').waitFor({state:'attached',timeout:45000})
 await page.locator('.studio-save-state[data-status="ready"]').first().waitFor({timeout:30000}).catch(()=>{})
 emit('setup','opened',{})

 async function frameAndLabel(){
  const iframe=page.locator('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)')
  await iframe.waitFor({timeout:15000})
  const frame=await (await iframe.elementHandle()).contentFrame()
  if(!frame)throw Error('active frame missing')
  const labels=small.nodes.filter(n=>n.kind==='task').map(n=>n.label)
  await frame.waitForFunction(known=>{
   const wanted=new Set(known)
   return [...document.querySelectorAll('.geDiagramContainer div,.geDiagramContainer text')].some(element=>{
    const box=element.getBoundingClientRect()
    return element.children.length===0&&wanted.has(element.textContent)&&box.width>2&&box.height>2&&box.left>=0&&box.top>=0&&box.right<=innerWidth&&box.bottom<=innerHeight
   })
  },labels,{timeout:45000})
  return {frame,iframe,labels}
 }

 async function captureActiveXML(){
  return await page.evaluate(async()=>{
   const active=document.querySelector('.drawio-viewport-active iframe.drawio-host:not(.drawio-host-pending)'),key='task014-memory:'+crypto.randomUUID()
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

 const idleMs=(quick?0.25:idleMinutes)*60*1000
 emit('idle','start',{plannedMs:idleMs})
 const idleEnd=Date.now()+idleMs
 let restartDetected=false,healthChecks=0
 while(Date.now()<idleEnd){
  await page.waitForTimeout(Math.min(15000,Math.max(1000,idleEnd-Date.now())))
  const health=await api(base+'/health').catch(()=>undefined)
  healthChecks++
  if(health?.value?.runtime?.instanceId&&seeded.instanceId&&health.value.runtime.instanceId!==seeded.instanceId)restartDetected=true
 }
 emit('idle','done',{healthChecks,restartDetected})

 const editMs=(quick?1:editMinutes)*60*1000
 emit('editing','start',{plannedMs:editMs})
 const editEnd=Date.now()+editMs
 let cycles=0,editFailures=0,saveReadyCount=0
 const editFailureSamples=[],editTarget=small.nodes.find(node=>node.kind==='task')
 while(Date.now()<editEnd){
  try{
   const {frame,iframe,labels}=await frameAndLabel()
   const point=await frame.evaluate(({known,nodeId})=>{
    const editor=window.flyMindTopicEditor,graph=editor?.graph,container=graph?.container
    if(graph&&container){
     const cell=Object.values(graph.getModel().cells).find(candidate=>candidate?.value?.getAttribute?.('fmId')===nodeId)
     const state=cell&&graph.view.getState(cell),shapeBox=state?.shape?.node?.getBoundingClientRect?.()
     const bounds=cell&&graph.getCellBounds(cell)
     if(bounds){
      const ratios=[[.5,.5],[.28,.28],[.72,.28],[.28,.72],[.72,.72],[.5,.28],[.28,.5],[.72,.5],[.5,.72]]
      let fallback
      for(const [rx,ry] of ratios){
       const gx=bounds.x+bounds.width*rx,gy=bounds.y+bounds.height*ry,hit=graph.getCellAt(gx,gy)
       const result={gx,gy,hitMatches:hit===cell}
       fallback??=result
       if(hit===cell){
        if(shapeBox&&shapeBox.width>0&&shapeBox.height>0)return {x:shapeBox.left+(gx-bounds.x)/bounds.width*shapeBox.width,y:shapeBox.top+(gy-bounds.y)/bounds.height*shapeBox.height,source:'native-node-shape'}
        return {x:gx-container.scrollLeft,y:gy-container.scrollTop,source:'native-node-state'}
       }
      }
      // If every candidate is covered by an edge hit path, do not silently edit
      // that edge and then mistake it for node-label coverage; fall through to
      // the visible text element instead.
      void fallback
     }
    }
    const wanted=new Set(known),element=[...document.querySelectorAll('.geDiagramContainer div,.geDiagramContainer text')].find(element=>{
     const box=element.getBoundingClientRect()
     return element.children.length===0&&wanted.has(element.textContent)&&box.width>2&&box.height>2&&box.left>=0&&box.top>=0&&box.right<=innerWidth&&box.bottom<=innerHeight
    })
    if(!element)return undefined
    const box=element.getBoundingClientRect(),ratios=[.5,.3,.7,.2,.8,.1,.9]
    for(const ry of ratios)for(const rx of ratios){
     const x=box.left+box.width*rx,y=box.top+box.height*ry,hit=document.elementFromPoint(x,y)
     if(hit===element)return {x,y,source:'label-dom'}
    }
    return undefined
   },{known:labels,nodeId:editTarget?.id})
   const box=await iframe.boundingBox()
   if(!point||!box)throw Error('label point unavailable')
   await page.mouse.dblclick(box.x+point.x,box.y+point.y)
   const editor=frame.locator('.mxCellEditor:visible').first()
   await editor.waitFor({timeout:8000})
   await page.keyboard.type('改'+cycles,{delay:5})
   await page.keyboard.press('Escape')
   await page.locator('.studio-save-state[data-status="dirty"],.studio-save-state[data-status="saving"]').first().waitFor({timeout:6000}).catch(()=>{})
   const ready=await page.locator('.studio-save-state[data-status="ready"]').first().waitFor({timeout:12000}).then(()=>true).catch(()=>false)
   if(ready)saveReadyCount++
   cycles++
  }catch(error){
   editFailures++
   if(editFailureSamples.length<8)editFailureSamples.push({cycle:cycles,message:String(error?.message??error).slice(0,300)})
   if(editFailures>12)throw Error('editing failed repeatedly: '+(error?.message??error))
   await page.waitForTimeout(1500)
  }
  const remaining=editEnd-Date.now()
  if(remaining>0)await page.waitForTimeout(Math.min(2000,remaining))
 }
 emit('editing','done',{cycles,editFailures,saveReadyCount,editFailureSamples})
 // Preserve the exact controlled fixture bytes that the export phase renders.
 // This is generated test data only; it is essential evidence when compact font
 // eligibility or post-edit draw.io serialization changes memory behavior.
 const editedXML=await captureActiveXML().catch(()=>undefined)
 if(editedXML){
  await writeFile(join(output,'edited-document.xml'),editedXML).catch(()=>{})
  const targetPattern=editTarget?new RegExp('<UserObject[^>]*fmId="'+editTarget.id.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'"[^>]*>[\\s\\S]{0,1400}'):undefined
  const fragment=targetPattern?(targetPattern.exec(editedXML)?.[0]??''):''
  const encodedLabel=/label="([^"]*)"/.exec(fragment)?.[1]??'',label=encodedLabel.replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&')
  emit('editing','xml-evidence',{bytes:Buffer.byteLength(editedXML),sha256:createHash('sha256').update(editedXML).digest('hex'),targetHtml:/html=1/.test(fragment),targetLabelPrefix:label.slice(0,240)})
 }

 emit('exports','start',{concurrency:5})
 const diagram=(await api(base+'/native/diagrams/'+encodeURIComponent(small.id))).value
 const exportHeaders={'Content-Type':'application/json','X-FlyMind-DataRoot-Id':seeded.dataRootId,Origin:origin}
 const submissions=await Promise.all([1,2,3,4,5].map(index=>{
  const started=performance.now()
  return api(base+'/native/diagrams/'+encodeURIComponent(small.id)+'/exports',{method:'POST',headers:exportHeaders,body:{expectedRevision:diagram.revision,requestId:'task014-mem-export-'+Date.now()+'-'+index}})
   .then(result=>({index,status:result.status,jobId:result.value?.id??result.value?.job?.id,ms:Math.round(performance.now()-started),code:result.value?.error??result.value?.code}))
 }))
 emit('exports','submitted',{submissions})
 const deadline=Date.now()+360000
 const finals=[]
 const pendingExports=new Map(submissions.filter(submission=>submission.jobId).map(submission=>[submission.jobId,submission]))
 for(const submission of submissions.filter(submission=>!submission.jobId))finals.push({...submission,final:'no-job'})
 while(pendingExports.size&&Date.now()<deadline){
  await Promise.all([...pendingExports.entries()].map(async([jobId,submission])=>{
   // Native export status is a subresource of /native; /exports alone is not a route.
   const poll=await api(base+'/native/exports/'+encodeURIComponent(jobId)).catch(error=>({error:String(error?.message??error)}))
   const job=poll?.value
   if(job&&(job.status==='succeeded'||job.status==='failed')){
    pendingExports.delete(jobId)
    finals.push({...submission,final:job.status,error:job.error?.code,attempts:job.attempts})
   }
  }))
  if(pendingExports.size)await new Promise(yes=>setTimeout(yes,1000))
 }
 for(const [jobId,submission] of pendingExports)finals.push({...submission,final:'timeout'})
 finals.sort((a,b)=>a.index-b.index)
 emit('exports','done',{finals})

 const finalHealth=await api(base+'/health').catch(()=>undefined)
 const restartObservable=!!seeded.instanceId
 const finalRestartDetected=restartObservable&&(restartDetected||(!!finalHealth?.value?.runtime?.instanceId&&finalHealth.value.runtime.instanceId!==seeded.instanceId))
 emit('teardown','final-health',{ok:finalHealth?.ok??false,instanceId:finalHealth?.value?.runtime?.instanceId,restartObservable,restartDetected:finalRestartDetected})
 assert.deepEqual(report.external,[],'external browser requests must be empty')
 assert.equal(finalHealth?.ok,true,'final application health check failed')
 if(restartObservable)assert.equal(finalRestartDetected,false,'application restart or replacement was detected')
 assert.equal(editFailures,0,'continuous editing had probe/input failures: '+JSON.stringify(editFailureSamples))
 assert.ok(cycles>0,'continuous editing completed no cycles')
 assert.equal(saveReadyCount,cycles,'not every continuous edit reached the committed ready state')
 assert.equal(submissions.every(submission=>submission.status===202&&submission.jobId),true,'not every concurrent export submission was admitted exactly once: '+JSON.stringify(submissions))
 assert.deepEqual(finals.map(row=>row.final),Array(5).fill('succeeded'),'not every admitted export succeeded: '+JSON.stringify(finals))
 report.ok=true
 await context.close().catch(()=>{})
 await owned.close().catch(()=>{})
}catch(error){
 report.error=error?.stack||String(error);process.exitCode=1
}finally{
 report.finishedAt=new Date().toISOString()
 await mkdir(output,{recursive:true}).catch(()=>{})
 await writeFile(join(output,'memory-scenarios-report.json'),JSON.stringify(report,null,2)).catch(()=>{})
 console.log('MEMORY-SCENARIOS-RESULT '+JSON.stringify({ok:report.ok,error:typeof report.error==='string'?report.error.split('\n')[0]:undefined,phases:report.phases.length}))
}
