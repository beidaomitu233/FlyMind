// Fixed, synthetic integration experiment. Never used by the product.
// Runs only as a child of the dedicated no-network memory watchdog.
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {fork} from 'node:child_process'
import {mkdtemp,readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {performance} from 'node:perf_hooks'
import {createCDPChildRenderer,fixedCDPChildSpawnOptions,describeProbeExportFailure} from './cdp-child-renderer.mjs'
import {checkFixedSVGDownload,expectFixedSVGInlineRejection} from './cdp-mcp-artifact-check.mjs'
import {fixedScreenshotMode,fixedTechnicalPNGMatches} from './cdp-technical-png-mode.mjs'

const [sample,compiled,resources,mode,...extra] = process.argv.slice(2)
const technicalFlag=process.env.FLYMIND_CDP_TECHNICAL??'0';if(!['0','1'].includes(technicalFlag))throw Error('ISOLATION_REQUIRED')
const technical=technicalFlag==='1'
const parentRestoreFlag=process.env.FLYMIND_CDP_PARENT_RESTORE??'0';if(!['0','1'].includes(parentRestoreFlag)||parentRestoreFlag==='1'&&!technical)throw Error('ISOLATION_REQUIRED')
const parentRestore=parentRestoreFlag==='1'
const screenshot=fixedScreenshotMode(process.env.FLYMIND_CDP_SCREENSHOT??'0',{technical,ipcMode:true,parentRestore,pageSubset:(process.env.FLYMIND_CDP_PAGE_SUBSET??'0')!=='0'})
const inProcessValue=process.env.FLYMIND_CDP_INPROCESS??'0'
if(!['0','1'].includes(inProcessValue)||inProcessValue==='1'&&(!technical||!parentRestore||screenshot||(process.env.FLYMIND_CDP_PAGE_SUBSET??'0')!=='0'||(process.env.FLYMIND_CDP_BLOB_URI??'0')!=='0'||(process.env.FLYMIND_CDP_CHUNK_URI??'0')!=='0'||(process.env.FLYMIND_CDP_TYPED_URI??'0')!=='0'))throw Error('ISOLATION_REQUIRED')
const inProcess=inProcessValue==='1'
if (process.platform !== 'linux' || process.getuid?.() === 0 || process.ppid !== 1 || process.env.FLYMIND_DIAG_DEDICATED !== '1' || process.env.NODE_OPTIONS !== '--import=/probe/cdp-no-playwright.mjs' || globalThis[Symbol.for('flymind.cdpProbe.noPlaywright')] !== true || sample !== 'small' || compiled !== '/work' || resources !== '/work/resources' || mode !== 'isolated' || extra.length || (process.env.FLYMIND_DIAG_WATERMARK_MIB??'560')!=='560') throw Error('ISOLATION_REQUIRED')
process.env.FLYMIND_RESOURCES_DIR = resources
const MiB = 1024 * 1024, started = performance.now(), root = '/sys/fs/cgroup'
const phase = name => { if (process.env.FLYMIND_DIAG_PHASES === '1') console.error(JSON.stringify({type:'phase',phase:name,elapsedMs:Math.round(performance.now()-started)})) }
const text = async path => (await readFile(path,'utf8')).trim()
const num = value => { if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error('INVALID_CGROUP'); return Number(value) }
const events = async () => Object.fromEntries((await text(join(root,'memory.events'))).split('\n').map(line => line.trim().split(/\s+/)).map(([key,value]) => [key,num(value)]))
const snapshot = async label => {const memoryStat=Object.fromEntries((await text(join(root,'memory.stat'))).split('\n').map(line=>line.trim().split(/\s+/)).filter(([key])=>['anon','file','shmem'].includes(key)).map(([key,value])=>[key,num(value)]));return {phase:label,current:num(await text(join(root,'memory.current'))),peak:num(await text(join(root,'memory.peak'))),events:await events(),nodeRSS:process.memoryUsage().rss,...memoryStat}}
const moduleAt = path => import(pathToFileURL(join(compiled,'lib',path)).href)
const require = createRequire(join(compiled,'package.json'))
const sdk = path => import(pathToFileURL(require.resolve(path)).href)
const sha = value => createHash('sha256').update(value).digest('hex')
const token = 'fixed-local-only-cloud-mcp-token-abcdefghijklmnopqrstuvwxyz'
const principal = teamId => ({user:{id:'probe-user',name:'Probe'},session:{id:'probe-session',expiresAt:Date.now()+600000},team:{id:teamId,name:'Probe',role:'editor'}})
const listen = async server => { await new Promise((yes,no) => { server.once('error',no); server.listen(0,'127.0.0.1',yes) }); return 'http://127.0.0.1:'+server.address().port }
const stop = async server => { if (!server?.listening) return; const done = new Promise(yes => server.close(yes)); server.closeAllConnections(); await done }
let content = {schemaVersion:1,id:'memory-small',kind:'flowchart',title:'内存隔离核验',nodes:[{id:'a',kind:'start',label:'核对中文需求'},{id:'b',kind:'end',label:'完成'}],edges:[{id:'ab',source:'a',target:'b',label:'通过'}],lanes:[],phases:[],groups:[]}
const report = {sample:technical?'product-technical':'product-small',pngMode:screenshot?'component-screenshot':'native-canvas',rendererMode:inProcess?'in-process':'child',kind:'isolated-cloud-mcp-cdp',ok:false,samples:[],note:'synthetic identity and patched compiled HTTP import; screenshot differs from canvas; not production; excludes Java, database server and host overhead'}
let authority,server,cloud,session,client,renderer,watchdogAbort=false
process.on('SIGTERM',() => { watchdogAbort=true; phase('cancel-requested'); void renderer?.close().catch(()=>{});void client?.close().catch(()=>{}) })
try {
 const max=num(await text(join(root,'memory.max'))),swap=num(await text(join(root,'memory.swap.max')))
 if (await text('/proc/self/cgroup') !== '0::/' || max > 704*MiB || swap !== 0 || JSON.stringify(await readdir('/sys/class/net')) !== '["lo"]') throw Error('ISOLATION_REQUIRED')
 const mounts=(await text('/proc/self/mountinfo')).split('\n')
 for(const path of ['/work/lib','/work/lib/server/cloud/http.js','/probe/cdp-no-playwright.mjs']){const mount=mounts.find(line=>line.split(' ')[4]===path);if(!mount||!mount.split(' ')[5].split(',').includes('ro'))throw Error('READ_ONLY_OVERLAY_REQUIRED')}
 const overlay=await readFile('/work/lib/server/cloud/http.js');if(overlay.length!==27069||sha(overlay)!=='2ca6f6a07318c515503c3a340d860414a9f3c29ca7faf99ddd4817ffe9bb29b1')throw Error('CDP_PROBE_OVERLAY_MISMATCH')
 report.overlay={sourceSHA256:'5df1c82a92720cc96c689fc4ef7dfcaf5713d4f62b02e5a9ca55033dc3fc7ef9',overlaySHA256:sha(overlay),bytes:overlay.length}
 report.cgroup={max,swap}; report.samples.push(await snapshot('start'))
 const [{createCloudHTTP},{CloudControlPlane},{createCloudMcpSession},{Client},{StreamableHTTPClientTransport}] = await Promise.all([
  moduleAt('server/cloud/http.js'),moduleAt('server/cloud/identity.js'),moduleAt('server/cloud/mcp.js'),sdk('@modelcontextprotocol/sdk/client/index.js'),sdk('@modelcontextprotocol/sdk/client/streamableHttp.js')
 ])
 const {runHeavyWork,transferSVGProof}=await moduleAt('server/heavy-work/runner.js')
 let restoreModel
 if(parentRestore){report.samples.push(await snapshot('before-parent-restore-import'));({restoreCapturedViewerModel:restoreModel}=await moduleAt('server/rendering/viewer-model-restore.js'));report.samples.push(await snapshot('after-parent-restore-import'))}
 if(technical){const {technicalReferenceContent}=await moduleAt('src/drawing/core/technical-sample.js');content=technicalReferenceContent('memory-technical')}
 const express=require('express'), directory=await mkdtemp('/tmp/flymind-cloud-probe-')
 authority=createServer(async(req,res) => {
  let raw=''; for await(const part of req) { raw+=part; if(raw.length>8192) { res.statusCode=413; res.end(); return } }
  res.setHeader('Content-Type','application/json')
  if(req.url!=='/app/flymind/session/introspect'||req.headers.authorization!=='Bearer '+token) {res.statusCode=401;res.end('{"code":401}');return}
  const {teamId}=JSON.parse(raw);res.end(JSON.stringify({code:200,data:principal(teamId)}))
 })
 const control=await listen(authority),identity=new CloudControlPlane(control,{allowInsecureLoopback:true})
 const app=express();server=createServer(app);const base=await listen(server)
 const verifyTree=async()=>{const until=Date.now()+5000;do{
  const members=(await text(join(root,'cgroup.procs'))).split(/\s+/).map(num).sort((a,b)=>a-b),procs=(await readdir('/proc')).filter(value=>/^\d+$/.test(value)).map(Number).sort((a,b)=>a-b),expected=[1,process.pid].sort((a,b)=>a-b)
  if(members.length===2&&procs.length===2&&members.every((pid,index)=>pid===expected[index])&&procs.every((pid,index)=>pid===expected[index]))return
  await new Promise(resolve=>setTimeout(resolve,50))
 }while(Date.now()<until);throw Object.assign(Error('process tree not verified'),{code:'VIEWER_TREE_UNCERTAIN'})}
 const spawnChild=()=>fork(fileURLToPath(new URL('./linux-cdp-viewer.mjs',import.meta.url)),['small',compiled,resources,'ipc'],fixedCDPChildSpawnOptions(process.env))
 report.rendererOutcome=[]
 if(inProcess){
  const [{createInProcessCDPRenderer},{createInProcessTechnicalDriver},runtime,{BROWSER_FONT_MANIFEST},{createCDPFrameDecoder},{availableHeavyMemory},{exportScale},{DRAWIO_VERSION}]=await Promise.all([import('./cdp-inprocess-renderer.mjs'),import('./cdp-inprocess-driver.mjs'),moduleAt('src/drawing/engine/runtime-assets.js'),moduleAt('src/drawing/engine/browser-font-manifest.js'),moduleAt('server/rendering/cdp-frames.js'),moduleAt('server/heavy-work/resources.js'),moduleAt('server/rendering/budgets.js'),moduleAt('src/drawing/engine/constants.js')])
  report.renderEvidence={events:[]};const driver=createInProcessTechnicalDriver({runtime,manifest:BROWSER_FONT_MANIFEST,technicalContent:content,createDecoder:createCDPFrameDecoder,availableMemory:availableHeavyMemory,exportScale,drawioVersion:DRAWIO_VERSION,onEvidence:event=>{if(report.renderEvidence.events.length<24)report.renderEvidence.events.push(event)}})
  renderer=createInProcessCDPRenderer({driver,sha256:sha,restoreModel,packageSVG:(svg,controls)=>runHeavyWork('svg-fonts',{svg,fontFile:'/work/resources/fonts/NotoSansCJKsc-Regular.otf'},controls),transferSVGProof,onOutcome:outcome=>{if(report.rendererOutcome.length<24)report.rendererOutcome.push(outcome)}})
 }else renderer=createCDPChildRenderer({spawnChild,verifyTree,sha256:sha,technical,parentRestore,restoreModel,packageSVG:(svg,controls)=>runHeavyWork('svg-fonts',{svg,fontFile:'/work/resources/fonts/NotoSansCJKsc-Regular.otf'},controls),transferSVGProof,onEvidence:evidence=>{report.renderEvidence=evidence},onOutcome:outcome=>{if(report.rendererOutcome.length<24)report.rendererOutcome.push(outcome)}})
 cloud=createCloudHTTP({controlPlaneURL:control,cloudDataRoot:join(directory,'teams'),publicOrigin:base,allowInsecureLoopback:true,renderer,serveAssets:false})
 app.use('/mcp',express.json({limit:'4mb'}),(req,res)=>{void session.handleRequest(req,res,req.body)})
 app.use(cloud.app)
 try {await cloud.workspaces.run(token,'probe-team','export:read',async () => {})} catch(error) {report.workspaceError={name:error?.name,code:error?.code,syscall:error?.syscall,message:String(error?.message??'').slice(0,300)};throw error}
 const health=await fetch(base+'/cloud-api/teams/probe-team/studio-api/health',{headers:{Authorization:'Bearer '+token}})
 report.healthStatus=health.status
 if(!health.ok){const body=await health.json().catch(()=>({}));report.healthError={code:body.code,error:body.error,message:body.message};throw Error('HEALTH_FAILED')}
 session=await createCloudMcpSession({cloudOrigin:base,teamId:'probe-team',token,identity,allowInsecureLoopback:true,waitMs:60000,pollMs:100})
 client=new Client({name:'isolated-flymind-probe',version:'1'})
 await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}))
 report.samples.push(await snapshot('connected'));phase('mcp-create-start')
 const result=await client.callTool({name:'create_diagram',arguments:{taskName:'隔离绘图测试',content,requestId:'probe-create'}})
 phase('mcp-create-finished')
 const data=result.structuredContent,image=result.content?.find(item=>item.type==='image')
 if(data?.exportError){report.exportError=data.exportError;report.exportFailureStage=describeProbeExportFailure(data.exportError.code,report.renderEvidence,report.rendererOutcome)}
 report.saved=Boolean(data?.saved)
 if(result.isError || !data?.saved || data.exportStatus!=='succeeded' || !data.workspaceGroupId || !image?.data) throw Object.assign(Error('MCP_CREATE_FAILED'),{probeStatus:String(data?.exportStatus??'unknown')})
 const png=Buffer.from(image.data,'base64')
 if(png.length<24 || !png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) || png.readUInt32BE(16)<1 || png.readUInt32BE(16)>2048 || png.readUInt32BE(20)<1 || png.readUInt32BE(20)>2048) throw Error('MCP_PNG_INVALID')
 if(data.width!==png.readUInt32BE(16)||data.height!==png.readUInt32BE(20)||technical&&!fixedTechnicalPNGMatches({width:data.width,height:data.height,sha256:sha(png)},screenshot))throw Error('MCP_PNG_MISMATCH')
 const jobResponse=await fetch(base+'/cloud-api/teams/probe-team/studio-api/native/exports/'+encodeURIComponent(data.jobId),{headers:{Authorization:'Bearer '+token}});if(!jobResponse.ok)throw Error('JOB_READ_FAILED')
 const job=await jobResponse.json();if(job?.status!=='succeeded'||job?.id!==data.jobId||job?.diagramId!==data.diagramId||job?.revision!==data.revision||job?.files?.png?.bytes!==png.length||job?.files?.png?.sha256!==sha(png))throw Error('JOB_MANIFEST_MISMATCH')
 const artifacts={}
 for(const format of ['svg','drawio']){const uri=data.resources?.[format];if(typeof uri!=='string')throw Error('MCP_RESOURCE_MISSING')
  if(technical&&format==='svg'){
   await expectFixedSVGInlineRejection(client,uri,data.resourceLimits?.svg,result.content,job.files?.svg?.bytes)
   artifacts.svg=await checkFixedSVGDownload({url:data.urls?.svg,base,jobId:data.jobId,token,expected:job.files?.svg,signal:AbortSignal.timeout(10000)})
  }else{const value=await client.readResource({uri}),body=value.contents?.[0]?.text;if(typeof body!=='string'||Buffer.byteLength(body)>2*MiB||job.files?.[format]?.bytes!==Buffer.byteLength(body)||job.files?.[format]?.sha256!==sha(body))throw Error('MCP_RESOURCE_MISMATCH');artifacts[format]={bytes:Buffer.byteLength(body),sha256:sha(body)}}
 }
 report.output={width:png.readUInt32BE(16),height:png.readUInt32BE(20),pngBytes:png.length,pngSHA256:sha(png),exportStatus:data.exportStatus,groupCreated:true,artifacts}
 report.samples.push(await snapshot('mcp-result'));report.ok=true
} catch(error) {
 report.error={code:typeof error?.code==='string'?error.code:'PROBE_FAILED',status:error?.probeStatus??error?.status};process.exitCode=1
} finally {
 try { await client?.close(); await session?.close(); await stop(server); await cloud?.close(); await stop(authority); if (!cloud) await renderer?.close() } catch { report.cleanupError='CLEANUP_UNCERTAIN'; report.ok=false;process.exitCode=1 }
 try { report.samples.push(await snapshot('final')); const first=report.samples[0]?.events,last=report.samples.at(-1)?.events; if(first&&last&&(last.oom!==first.oom||last.oom_kill!==first.oom_kill)){report.oomObserved=true;report.ok=false;process.exitCode=1} } catch {report.memoryError=true;report.ok=false;process.exitCode=1}
 report.watchdogAbort=watchdogAbort;phase('probe-finished');console.log(JSON.stringify(report))
}
