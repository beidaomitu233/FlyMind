// Fixed, synthetic integration experiment. Never used by the product.
// Runs only as a child of the dedicated no-network memory watchdog.
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {mkdtemp,readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {performance} from 'node:perf_hooks'
import {createViewerProbeRenderer} from './linux-viewer-export-renderer.mjs'
import {createFixedViewerDriver} from './linux-viewer-export-driver.mjs'

const [sample,compiled,resources,mode,...extra] = process.argv.slice(2)
if (process.platform !== 'linux' || process.getuid?.() === 0 || process.ppid !== 1 || process.env.FLYMIND_DIAG_DEDICATED !== '1' || sample !== 'small' || compiled !== '/work' || resources !== '/work/resources' || mode !== 'isolated' || extra.length) throw Error('ISOLATION_REQUIRED')
process.env.FLYMIND_RESOURCES_DIR = resources
const MiB = 1024 * 1024, started = performance.now(), root = '/sys/fs/cgroup'
const phase = name => { if (process.env.FLYMIND_DIAG_PHASES === '1') console.error(JSON.stringify({type:'phase',phase:name,elapsedMs:Math.round(performance.now()-started)})) }
const text = async path => (await readFile(path,'utf8')).trim()
const num = value => { if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error('INVALID_CGROUP'); return Number(value) }
const events = async () => Object.fromEntries((await text(join(root,'memory.events'))).split('\n').map(line => line.trim().split(/\s+/)).map(([key,value]) => [key,num(value)]))
const snapshot = async label => ({phase:label,current:num(await text(join(root,'memory.current'))),peak:num(await text(join(root,'memory.peak'))),events:await events(),nodeRSS:process.memoryUsage().rss})
const moduleAt = path => import(pathToFileURL(join(compiled,'lib',path)).href)
const require = createRequire(join(compiled,'package.json'))
const sdk = path => import(pathToFileURL(require.resolve(path)).href)
const sha = value => createHash('sha256').update(value).digest('hex')
const token = 'fixed-local-only-cloud-mcp-token-abcdefghijklmnopqrstuvwxyz'
const principal = teamId => ({user:{id:'probe-user',name:'Probe'},session:{id:'probe-session',expiresAt:Date.now()+600000},team:{id:teamId,name:'Probe',role:'editor'}})
const listen = async server => { await new Promise((yes,no) => { server.once('error',no); server.listen(0,'127.0.0.1',yes) }); return 'http://127.0.0.1:'+server.address().port }
const stop = async server => { if (!server?.listening) return; const done = new Promise(yes => server.close(yes)); server.closeAllConnections(); await done }
const content = {schemaVersion:1,id:'memory-small',kind:'flowchart',title:'内存隔离核验',nodes:[{id:'a',kind:'start',label:'核对中文需求'},{id:'b',kind:'end',label:'完成'}],edges:[{id:'ab',source:'a',target:'b',label:'通过'}],lanes:[],phases:[],groups:[]}
const report = {sample:'product-small',kind:'isolated-cloud-mcp-viewer',ok:false,samples:[],note:'synthetic identity; fixed-sample experiment; excludes Java, database server and host overhead'}
let authority,server,cloud,session,client,renderer,watchdogAbort=false
process.on('SIGTERM',() => { watchdogAbort=true; phase('cancel-requested'); void client?.close().catch(()=>{}) })
try {
 const max=num(await text(join(root,'memory.max'))),swap=num(await text(join(root,'memory.swap.max')))
 if (await text('/proc/self/cgroup') !== '0::/' || max > 704*MiB || swap !== 0 || JSON.stringify(await readdir('/sys/class/net')) !== '["lo"]') throw Error('ISOLATION_REQUIRED')
 const mount=(await text('/proc/self/mountinfo')).split('\n').find(line => line.split(' ')[4] === '/work/lib')
 if (!mount || !mount.split(' ')[5].split(',').includes('ro')) throw Error('READ_ONLY_LIB_REQUIRED')
 report.cgroup={max,swap}; report.samples.push(await snapshot('start'))
 const [{createCloudHTTP},{CloudControlPlane},{createCloudMcpSession},{Client},{StreamableHTTPClientTransport}] = await Promise.all([
  moduleAt('server/cloud/http.js'),moduleAt('server/cloud/identity.js'),moduleAt('server/cloud/mcp.js'),sdk('@modelcontextprotocol/sdk/client/index.js'),sdk('@modelcontextprotocol/sdk/client/streamableHttp.js')
 ])
 const express=require('express'), directory=await mkdtemp('/tmp/flymind-cloud-probe-')
 authority=createServer(async(req,res) => {
  let raw=''; for await(const part of req) { raw+=part; if(raw.length>8192) { res.statusCode=413; res.end(); return } }
  res.setHeader('Content-Type','application/json')
  if(req.url!=='/app/flymind/session/introspect'||req.headers.authorization!=='Bearer '+token) {res.statusCode=401;res.end('{"code":401}');return}
  const {teamId}=JSON.parse(raw);res.end(JSON.stringify({code:200,data:principal(teamId)}))
 })
 const control=await listen(authority),identity=new CloudControlPlane(control,{allowInsecureLoopback:true})
 const app=express();server=createServer(app);const base=await listen(server)
 report.renderMemory=[]
 const driver=await createFixedViewerDriver(compiled,resources,{onMemoryDiagnostics:value=>report.renderMemory.push(value)});renderer=createViewerProbeRenderer({driver,sha256:sha})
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
 if(data?.exportError)report.exportError=data.exportError
 report.saved=Boolean(data?.saved)
 if(result.isError || !data?.saved || data.exportStatus!=='succeeded' || !data.workspaceGroupId || !image?.data) throw Object.assign(Error('MCP_CREATE_FAILED'),{probeStatus:String(data?.exportStatus??'unknown')})
 const png=Buffer.from(image.data,'base64')
 if(png.length<24 || !png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) || png.readUInt32BE(16)<1 || png.readUInt32BE(16)>2048 || png.readUInt32BE(20)<1 || png.readUInt32BE(20)>2048) throw Error('MCP_PNG_INVALID')
 report.output={width:png.readUInt32BE(16),height:png.readUInt32BE(20),pngBytes:png.length,pngSHA256:sha(png),exportStatus:data.exportStatus,groupCreated:true}
 report.samples.push(await snapshot('mcp-result'));report.ok=true
} catch(error) {
 report.error={code:typeof error?.code==='string'?error.code:'PROBE_FAILED',status:error?.probeStatus??error?.status};process.exitCode=1
} finally {
 try { await client?.close(); await session?.close(); await stop(server); await cloud?.close(); await stop(authority); if (!cloud) await renderer?.close() } catch { report.cleanupError='CLEANUP_UNCERTAIN'; report.ok=false;process.exitCode=1 }
 try { report.samples.push(await snapshot('final')); const first=report.samples[0]?.events,last=report.samples.at(-1)?.events; if(first&&last&&(last.oom!==first.oom||last.oom_kill!==first.oom_kill)){report.oomObserved=true;report.ok=false;process.exitCode=1} } catch {report.memoryError=true;report.ok=false;process.exitCode=1}
 report.watchdogAbort=watchdogAbort;phase('probe-finished');console.log(JSON.stringify(report))
}
