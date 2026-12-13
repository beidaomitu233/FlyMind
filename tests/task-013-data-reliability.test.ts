import {after,test} from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import {spawn,type ChildProcess} from 'node:child_process'
import {EventEmitter,once} from 'node:events'
import {createHash} from 'node:crypto'
import {DiagramStore,PROJECT_ROOT,type NativeMutation} from '../server/store'
import {NativeDiagramService} from '../server/application/native-diagrams'
import {createNativeCanvasProject} from '../src/drawing/engine/native-canvas'
import {NativeSaveSession,recoverNativeSession,type NativeSessionOptions} from '../src/drawing/state/native-session'
import {NativeApiError,type DraftRepository,type NativeDraft,type NativeDraftKey,type NativeDraftUpdate,type NativeDrawingRecord,type NativeHealth,type NativeSaveRequest,type NativeTransport} from '../src/drawing/services/native-types'
import {acceptsDraftGuard,draftKey,draftSessionKey,validateNativeDraft} from '../src/drawing/services/native-drafts'

const clone=<T>(value:T):T=>structuredClone(value)
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
async function until(predicate:()=>boolean|Promise<boolean>,message='controlled checkpoint not reached',attempts=200,intervalMs=10){
  for(let i=0;i<attempts;i++){if(await predicate())return;await sleep(intervalMs)}
  assert.fail(message)
}

const diagramId='task013-canvas'
const canvasXML='<mxfile><diagram id="page" name="数据可靠性"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="甲" vertex="1" parent="1"><mxGeometry x="80" y="80" width="120" height="48" as="geometry"/></mxCell><mxCell id="b" value="乙" vertex="1" parent="1"><mxGeometry x="280" y="80" width="120" height="48" as="geometry"/></mxCell><mxCell id="edge" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>'
function setCellValue(xml:string,cell:string,value:string){
  const pattern=new RegExp('(id="'+cell+'" value=")[^"]*(")')
  assert.match(xml,pattern,'fixture cell must exist before editing')
  return xml.replace(pattern,'$1'+value+'$2')
}
const sha256=(value:string)=>createHash('sha256').update(value).digest('hex')
function mutation(requestId:string,operation:NativeMutation['operation'],dataRootId:string):NativeMutation{
  return {requestId,requestHash:sha256(requestId),operation,expectedDataRootId:dataRootId}
}
async function temporary(prefix:string){return mkdtemp(join(tmpdir(),prefix))}
async function cleanup(directory:string){
  assert.ok(resolve(directory).startsWith(resolve(tmpdir())+sep)&&directory.includes('flymind-task-013-'))
  await rm(directory,{recursive:true,force:true,maxRetries:8,retryDelay:100})
}
async function setupCanvas(prefix:string){
  const directory=await temporary(prefix),root=join(directory,'data'),store=new DiagramStore(root)
  await store.init({seedExamples:false})
  const service=new NativeDiagramService(store,true)
  const project=await createNativeCanvasProject(canvasXML,{id:diagramId,title:'TASK-013 隔离画布',createdAt:1000,updatedAt:1000})
  const record=await store.createNativeDrawing(project,null,mutation('task013-create','create',service.dataRootId!))
  return {directory,root,store,service,record,project}
}
function sql<T>(store:DiagramStore,fn:(db:Database.Database)=>T):T{
  const db=new Database(store.databasePath)
  try{return fn(db)}finally{db.close()}
}
function storageStats(store:DiagramStore,id=diagramId){
  return sql(store,db=>{
    const row=db.prepare('SELECT revision,deleted_at FROM diagrams WHERE id=?').get(id) as {revision:number;deleted_at:number|null}|undefined
    const versions=(db.prepare('SELECT count(*) n FROM diagram_versions WHERE diagram_id=?').get(id) as {n:number}).n
    const duplicateVersions=(db.prepare('SELECT count(*) n FROM (SELECT revision FROM diagram_versions WHERE diagram_id=? GROUP BY revision HAVING count(*)>1)').get(id) as {n:number}).n
    const requestTable=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='native_mutation_requests'").get()
    const requests=requestTable?(db.prepare('SELECT count(*) n FROM native_mutation_requests WHERE diagram_id=?').get(id) as {n:number}).n:0
    const distinctRequests=requestTable?(db.prepare('SELECT count(DISTINCT request_id) n FROM native_mutation_requests WHERE diagram_id=?').get(id) as {n:number}).n:0
    return {present:!!row,revision:row?.revision??0,deleted:row?.deleted_at!==null&&row?.deleted_at!==undefined,versions,duplicateVersions,requests,distinctRequests,integrity:db.pragma('integrity_check',{simple:true}) as string}
  })
}
function versionXMLs(store:DiagramStore,id=diagramId):Map<number,string>{
  return sql(store,db=>new Map((db.prepare('SELECT revision,document FROM diagram_versions WHERE diagram_id=? ORDER BY revision').all(id) as Array<{revision:number;document:string}>).map(row=>[row.revision,(JSON.parse(row.document) as {rendering:{engine:{xml:string}}}).rendering.engine.xml])))
}
function assertContiguousHistory(store:DiagramStore,throughRevision:number,id=diagramId){
  const revisions=[...versionXMLs(store,id).keys()].sort((a,b)=>a-b)
  assert.deepEqual(revisions,Array.from({length:throughRevision},(_,index)=>index+1),'durable revision history must be contiguous with no missing confirmed revision')
}
function assertRoundRevisionLabels(store:DiagramStore,prefix:string,rounds:number,id=diagramId){
  const versions=versionXMLs(store,id)
  for(let round=1;round<=rounds;round++)assert.ok(versions.get(round+1)?.includes('value="'+prefix+round+'"'),'revision '+(round+1)+' must retain '+prefix+round)
}

const evidence:{task:string;startedAt:string;node:string;platform:string;scope:string;unverified:string[];finishedAt?:string;cases:Array<Record<string,unknown>>}={
  task:'TASK-013 data reliability',startedAt:new Date().toISOString(),node:process.version,platform:process.platform,
  scope:'isolated temporary SQLite workspaces; canvas-only native documents are used for 20-round fault injection so every round exercises the real DiagramStore/NativeDiagramService commit, CAS, receipt and history path without browser rendering',
  unverified:[
    'browser IndexedDB was not reopened in a real browser in this low-memory parallel-agent run; the same DraftRepository contract is fault-tested in native-session unit tests, while these 20-round service tests use an atomic SQLite implementation of that contract',
    'production cloud realtime subscription propagation is outside this local storage task; overlapping writes after the retry preflight are linearizable as later writes and remain protected by CAS or explicit collaborative merge',
    'no production workspace, production backup or real user diagram was accessed'
  ],
  cases:[]
}
function recordCase(name:string,data:Record<string,unknown>){evidence.cases.push({name,...data})}
after(async()=>{
  evidence.finishedAt=new Date().toISOString()
  const output=resolve(PROJECT_ROOT,'output','playwright','task-013')
  await mkdir(output,{recursive:true})
  await writeFile(join(output,'reliability-report.json'),JSON.stringify(evidence,null,2))
})

/** Durable draft repository used by the session tests. It implements the same
 * compare-and-move journal contract in a separate temporary SQLite database;
 * no production workspace or browser profile is touched. */
class SqliteDraftRepository implements DraftRepository {
  private db:Database.Database|undefined
  constructor(readonly path:string){}
  private connection(){
    if(!this.db){
      this.db=new Database(this.path,{timeout:10000})
      this.db.pragma('journal_mode = WAL');this.db.pragma('synchronous = FULL')
      this.db.exec('CREATE TABLE IF NOT EXISTS drafts(key TEXT PRIMARY KEY,value TEXT NOT NULL CHECK(json_valid(value)));CREATE TABLE IF NOT EXISTS sessions(scope TEXT PRIMARY KEY,key TEXT,generation INTEGER NOT NULL,journal_version INTEGER NOT NULL,latest_seq INTEGER NOT NULL)')
    }
    return this.db
  }
  close(){this.db?.close();this.db=undefined}
  async write(input:NativeDraftUpdate):Promise<boolean>{
    const update=clone(input),db=this.connection()
    return db.transaction(()=>{
      const scope=JSON.stringify(draftSessionKey(update.key)),key=JSON.stringify(draftKey(update.key))
      const previous=db.prepare('SELECT * FROM sessions WHERE scope=?').get(scope) as {key:string|null;generation:number;journal_version:number;latest_seq:number}|undefined
      const previousGuard=previous?{generation:previous.generation,journalVersion:previous.journal_version,latestSeq:previous.latest_seq}:undefined
      if(!acceptsDraftGuard(previousGuard,update.guard))return false
      if(previous?.key)db.prepare('DELETE FROM drafts WHERE key=?').run(previous.key)
      if(update.draft)db.prepare('INSERT OR REPLACE INTO drafts(key,value) VALUES(?,?)').run(key,JSON.stringify(update.draft))
      else db.prepare('DELETE FROM drafts WHERE key=?').run(key)
      db.prepare('INSERT OR REPLACE INTO sessions(scope,key,generation,journal_version,latest_seq) VALUES(?,?,?,?,?)').run(scope,update.draft?key:null,update.guard.generation,update.guard.journalVersion,update.guard.latestSeq)
      return true
    }).immediate()
  }
  async get(key:NativeDraftKey):Promise<NativeDraft|undefined>{
    const row=this.connection().prepare('SELECT value FROM drafts WHERE key=?').get(JSON.stringify(draftKey(key))) as {value:string}|undefined
    return row?validateNativeDraft(JSON.parse(row.value)):undefined
  }
  async list(filter:{dataRootId?:string;diagramId?:string}={}):Promise<NativeDraft[]>{
    const rows=this.connection().prepare('SELECT value FROM drafts').all() as {value:string}[]
    return rows.map(row=>validateNativeDraft(JSON.parse(row.value))).filter(draft=>(!filter.dataRootId||draft.dataRootId===filter.dataRootId)&&(!filter.diagramId||draft.diagramId===filter.diagramId))
  }
}

function asNativeApiError(error:unknown):NativeApiError{
  if(error instanceof NativeApiError)return error
  const value=error as {message?:string;status?:number;code?:string;currentRevision?:number}
  return new NativeApiError(value?.message||'原生服务请求失败',Number.isSafeInteger(value?.status)?value.status!:0,value?.code||'REQUEST_FAILED',Number.isSafeInteger(value?.currentRevision)?value.currentRevision:undefined)
}
type TransportFailure='online'|'drop-before'|'drop-after'|'server-before'|'server-after'|'hang-before'|'hang-after'
class ServiceTransport implements NativeTransport {
  readonly expectedDataRootId:string
  mode:TransportFailure='online'
  readonly requests:NativeSaveRequest[]=[]
  completions=0
  private hung:Array<(error:unknown)=>void>=[]
  constructor(readonly service:NativeDiagramService){this.expectedDataRootId=service.dataRootId!}
  async health():Promise<NativeHealth>{
    if(this.mode==='server-before')throw new NativeApiError('服务不可用',503,'SERVICE_UNAVAILABLE')
    return {name:'flymind',version:'task-013',storage:'sqlite',dataRootId:this.service.dataRootId!,capabilities:{nativePilot:true,nativeDocumentWrites:true,mixedWorkspace:false}}
  }
  async get(id:string):Promise<NativeDrawingRecord>{
    if(this.mode==='server-before')throw new NativeApiError('服务不可用',503,'SERVICE_UNAVAILABLE')
    try{return await this.service.getDrawing(id)}catch(error){throw asNativeApiError(error)}
  }
  async saveEditor(id:string,request:NativeSaveRequest):Promise<NativeDrawingRecord>{
    this.requests.push(clone(request))
    const mode=this.mode
    const failure=mode.startsWith('server')?new NativeApiError('服务不可用',503,'SERVICE_UNAVAILABLE'):new NativeApiError('网络连接中断，提交结果尚未确认',0,'NETWORK_ERROR')
    if(mode==='drop-before'||mode==='server-before')throw failure
    if(mode==='hang-before')return this.hang()
    let record:NativeDrawingRecord
    try{record=await this.service.saveEditor(id,clone(request),this.service.dataRootId)}catch(error){throw asNativeApiError(error)}
    this.completions++
    if(mode==='drop-after'||mode==='server-after')throw failure
    if(mode==='hang-after')return this.hang()
    return record
  }
  private hang():Promise<NativeDrawingRecord>{
    return new Promise<NativeDrawingRecord>((_resolve,reject)=>{this.hung.push(reject)})
  }
  releaseHung(error=new NativeApiError('客户端等待超时',0,'NETWORK_ERROR')){
    const pending=this.hung.splice(0)
    for(const reject of pending)reject(error)
  }
}
function sessionOptions(service:NativeDiagramService,transport:ServiceTransport,drafts:DraftRepository):NativeSessionOptions{
  return {dataRootId:service.dataRootId!,diagramId,transport,drafts}
}

test('断网和 5xx 各 10 轮后同 requestId 精确重试；20 个确认修订零丢失且只写一次',async()=>{
  const s=await setupCanvas('flymind-task-013-network-'),repo=new SqliteDraftRepository(join(s.directory,'drafts.sqlite')),transport=new ServiceTransport(s.service)
  const rounds:Array<Record<string,unknown>>=[]
  try{
    const session=await NativeSaveSession.open(sessionOptions(s.service,transport,repo))
    const phases:TransportFailure[]=['drop-before','drop-after','server-before','server-after']
    let expectedRevision=1
    for(let round=1;round<=20;round++){
      const phase=phases[(round-1)%phases.length],label='断网'+round
      transport.mode=phase
      await session.edit(setCellValue(session.snapshot().latestXML,'a',label))
      const callsBefore=transport.requests.length
      await assert.rejects(session.flush(),(error:unknown)=>{const failure=error as NativeApiError;return failure.uncertain&&(phase.startsWith('server')?failure.status===503:failure.status===0)})
      assert.equal(session.snapshot().status,'offline');assert.ok(session.snapshot().inflight)
      const during=await s.service.getDrawing(diagramId)
      assert.equal(during.revision,phase.endsWith('after')?expectedRevision+1:expectedRevision,'fault injection boundary must be unambiguous')
      transport.mode='online'
      await session.retry()
      assert.equal(session.snapshot().status,'ready');assert.equal(session.snapshot().dirty,false);assert.equal(session.snapshot().baseRevision,expectedRevision+1)
      assert.equal(transport.requests.length,callsBefore+2)
      const first=transport.requests.at(-2)!,retry=transport.requests.at(-1)!
      assert.deepEqual(retry,first,'retry must preserve XML, expectedRevision and requestId exactly')
      const current=await s.service.getDrawing(diagramId)
      assert.equal(current.revision,expectedRevision+1);assert.ok(current.document.rendering.engine.xml.includes('value="'+label+'"'))
      const misuse={xml:setCellValue(first.xml,'b','键滥用'+round),expectedRevision:first.expectedRevision,requestId:first.requestId}
      await assert.rejects(s.service.saveEditor(diagramId,misuse,s.service.dataRootId),(error:unknown)=>{const failure=error as {status?:number;code?:string};return failure.status===409&&failure.code==='IDEMPOTENCY_KEY_REUSED'})
      assert.equal((await s.service.getDrawing(diagramId)).revision,expectedRevision+1,'changed payload behind an existing requestId must not write')
      rounds.push({round,phase,requestId:first.requestId,attempts:2,idempotencyMisuseRejected:true,revisionAfterFault:during.revision,finalRevision:current.revision})
      expectedRevision++
    }
    await session.close()
    const stats=storageStats(s.store)
    assert.equal(stats.revision,21);assert.equal(stats.versions,21);assert.equal(stats.requests,21);assert.equal(stats.distinctRequests,21);assert.equal(stats.duplicateVersions,0);assert.equal(stats.integrity,'ok')
    assertContiguousHistory(s.store,21);assertRoundRevisionLabels(s.store,'断网',20)
    assert.equal((await repo.list({diagramId})).length,0)
    recordCase('network-and-5xx-exact-retry',{roundCounts:{total:20,dropBefore:5,dropAfter:5,serverBefore:5,serverAfter:5},rounds,finalRevision:stats.revision,storage:stats,assertions:['20/20 uncertain failures retained an inflight draft before retry','retry XML/expectedRevision/requestId were byte-identical','20/20 changed-payload reuses of the same requestId were rejected with IDEMPOTENCY_KEY_REUSED and wrote nothing','exactly one diagram_versions row and one mutation receipt were added per round','every confirmed round label is present in its durable historical revision']})
  }finally{transport.releaseHung();repo.close();await cleanup(s.directory)}
})

test('客户端超时并中断会话 20 轮；恢复草稿后精确重试且不重复提交',async()=>{
  const s=await setupCanvas('flymind-task-013-timeout-'),repo=new SqliteDraftRepository(join(s.directory,'drafts.sqlite')),transport=new ServiceTransport(s.service)
  const rounds:Array<Record<string,unknown>>=[]
  try{
    let expectedRevision=1
    for(let round=1;round<=20;round++){
      const phase:TransportFailure=round%2===1?'hang-before':'hang-after',label='超时'+round
      const session=await NativeSaveSession.open(sessionOptions(s.service,transport,repo))
      await session.edit(setCellValue(session.snapshot().latestXML,'a',label))
      transport.mode=phase
      const callsBefore=transport.requests.length,beforeStats=storageStats(s.store)
      const flushing=session.flush().catch(error=>error)
      await until(()=>transport.requests.length===callsBefore+1,'timeout request was not started')
      const original=clone(transport.requests.at(-1)!)
      await until(async()=>(await repo.list({diagramId})).some(draft=>draft.inflight?.request.requestId===original.requestId),'inflight request was not durably journaled')
      if(phase==='hang-after')await until(async()=>(await s.service.getDrawing(diagramId)).revision===expectedRevision+1,'server commit did not finish behind the timed-out response')
      else assert.equal((await s.service.getDrawing(diagramId)).revision,expectedRevision)
      await session.close()
      transport.releaseHung();await flushing;transport.mode='online'
      const saved=(await repo.list({diagramId})).filter(draft=>draft.inflight?.request.requestId===original.requestId)
      assert.equal(saved.length,1,'closed interrupted session must leave one recoverable exact request')
      const recovered=await recoverNativeSession(sessionOptions(s.service,transport,repo),saved[0])
      assert.equal(recovered.kind,'pending-retry');assert.ok('session' in recovered)
      await recovered.session.retry()
      assert.equal(recovered.session.snapshot().status,'ready');assert.equal(recovered.session.snapshot().baseRevision,expectedRevision+1);assert.equal(recovered.session.snapshot().dirty,false)
      await recovered.session.close()
      const retried=transport.requests.at(-1)!
      assert.deepEqual(retried,original,'recovered retry must reuse the timed-out request byte-for-byte')
      const current=await s.service.getDrawing(diagramId),afterStats=storageStats(s.store)
      assert.equal(current.revision,expectedRevision+1);assert.ok(current.document.rendering.engine.xml.includes('value="'+label+'"'))
      assert.equal(afterStats.versions,beforeStats.versions+1);assert.equal(afterStats.requests,beforeStats.requests+1)
      rounds.push({round,phase,requestId:original.requestId,committedBeforeRecovery:phase==='hang-after',finalRevision:current.revision})
      expectedRevision++
    }
    const stats=storageStats(s.store)
    assert.equal(stats.revision,21);assert.equal(stats.versions,21);assert.equal(stats.requests,21);assert.equal(stats.duplicateVersions,0);assert.equal(stats.integrity,'ok')
    assertContiguousHistory(s.store,21);assertRoundRevisionLabels(s.store,'超时',20)
    const remaining=await repo.list({diagramId})
    assert.equal(remaining.length,20,'recovery intentionally preserves each source journal after its fork has completed')
    assert.ok(remaining.every(draft=>draft.inflight&&rounds.some(round=>round.requestId===draft.inflight!.request.requestId)),'only the original interrupted source journals may remain; completed recovery forks must be cleared')
    recordCase('client-timeout-session-interruption',{roundCounts:{total:20,hangBefore:10,hangAfter:10},rounds,finalRevision:stats.revision,storage:stats,sourceDraftsPreserved:remaining.length,assertions:['10 rounds timed out before the service write and 10 after the durable service write','every interrupted session left a durable inflight draft before recovery','recovery replayed the identical requestId/XML/expectedRevision','final SQLite history contains exactly one new revision per round','completed fork journals are cleared; source journals remain explicitly recoverable as in the existing session contract']})
  }finally{transport.releaseHung();repo.close();await cleanup(s.directory)}
})

class ChildLines {
  private readonly emitter=new EventEmitter()
  private readonly seen=new Map<string,unknown>()
  stderr=''
  constructor(child:ChildProcess){
    let buffer=''
    child.stdout?.on('data',chunk=>{
      buffer+=chunk.toString()
      for(;;){
        const index=buffer.indexOf('\n');if(index<0)break
        const line=buffer.slice(0,index).trim();buffer=buffer.slice(index+1)
        if(!line)continue
        try{const value=JSON.parse(line);if(typeof value?.type==='string'&&!this.seen.has(value.type)){this.seen.set(value.type,value);this.emitter.emit(value.type,value)}}catch{/* diagnostics are collected in stderr/exit status */}
      }
    })
    child.stderr?.on('data',chunk=>{this.stderr+=chunk.toString()})
    child.on('exit',()=>this.emitter.emit('exit'))
  }
  wait(type:string,timeoutMs=15000):Promise<any>{
    if(this.seen.has(type))return Promise.resolve(this.seen.get(type))
    return new Promise((resolve,reject)=>{
      const cleanup=()=>{clearTimeout(timer);this.emitter.off(type,found);this.emitter.off('exit',exited)}
      const found=(value:unknown)=>{cleanup();resolve(value)}
      const exited=()=>{cleanup();reject(new Error('crash writer exited before '+type+'; stderr='+this.stderr))}
      const timer=setTimeout(()=>{cleanup();reject(new Error('timed out waiting for '+type+'; stderr='+this.stderr))},timeoutMs)
      this.emitter.once(type,found);this.emitter.once('exit',exited)
    })
  }
}

test('真实子进程在提交前后强退各 10 轮；WAL 恢复后原 requestId 只落一次修订',async()=>{
  const s=await setupCanvas('flymind-task-013-crash-'),probe=join(PROJECT_ROOT,'scripts','probes','task-013-crash-writer.mjs')
  const rounds:Array<Record<string,unknown>>=[]
  try{
    for(let round=1;round<=20;round++){
      const mode=round%2===1?'before':'after',beforeStats=storageStats(s.store),beforeRevision=beforeStats.revision
      const child=spawn(process.execPath,['--import','tsx',probe,s.root,String(round),mode],{cwd:PROJECT_ROOT,stdio:['ignore','pipe','pipe'],windowsHide:true})
      const lines=new ChildLines(child)
      let request:NativeSaveRequest|undefined,afterCrashRevision=0,committedBeforeRetry=false
      try{
        const announced=await lines.wait('request') as {request:NativeSaveRequest}
        request=announced.request
        await lines.wait(mode==='before'?'before-commit':'after-commit')
        child.kill()
        await once(child,'exit')
        assert.equal(lines.stderr,'','crash writer stderr should remain empty before the controlled kill')
        const restarted=new NativeDiagramService(new DiagramStore(s.root),true)
        afterCrashRevision=(await restarted.getDrawing(diagramId)).revision
        committedBeforeRetry=afterCrashRevision===beforeRevision+1
        if(mode==='before')assert.equal(afterCrashRevision,beforeRevision,'pre-commit kill must not leave a partial write')
        else assert.equal(afterCrashRevision,beforeRevision+1,'post-commit kill must retain the durable transaction')
        const first=await restarted.saveEditor(diagramId,request,restarted.dataRootId)
        const second=await restarted.saveEditor(diagramId,request,restarted.dataRootId)
        assert.deepEqual(second,first,'exact retry after crash recovery must return the same receipt/result')
        const current=await restarted.getDrawing(diagramId),afterStats=storageStats(s.store)
        assert.equal(current.revision,beforeRevision+1);assert.ok(current.document.rendering.engine.xml.includes('value="强退'+round+'"'))
        assert.equal(afterStats.versions,beforeStats.versions+1);assert.equal(afterStats.requests,beforeStats.requests+1);assert.equal(afterStats.duplicateVersions,0)
        rounds.push({round,mode,requestId:request.requestId,beforeRevision,afterCrashRevision,committedBeforeRetry,finalRevision:current.revision})
      }finally{
        if(child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit').catch(()=>{})}
      }
    }
    const stats=storageStats(s.store)
    assert.equal(stats.revision,21);assert.equal(stats.versions,21);assert.equal(stats.requests,21);assert.equal(stats.distinctRequests,21);assert.equal(stats.duplicateVersions,0);assert.equal(stats.integrity,'ok')
    assertContiguousHistory(s.store,21);assertRoundRevisionLabels(s.store,'强退',20)
    recordCase('process-kill-crash-recovery',{roundCounts:{total:20,killBeforeCommit:10,killAfterCommit:10},rounds,finalRevision:stats.revision,storage:stats,assertions:['10 controlled kills occurred before the commit transaction started','10 controlled kills occurred after commit but before the response','SQLite WAL recovery never exposed a half-written revision','the same requestId retried after restart produced exactly one version and one receipt per round','every killed-round label is present in exactly one durable historical revision']})
  }finally{await cleanup(s.directory)}
})

test('双客户端同图并发各 20 轮：本地 CAS 明确冲突，协同合并不静默覆盖',async()=>{
  const s=await setupCanvas('flymind-task-013-concurrency-')
  try{
    const strictA=new NativeDiagramService(new DiagramStore(s.root),true),strictB=new NativeDiagramService(new DiagramStore(s.root),true)
    const strictRounds:Array<Record<string,unknown>>=[]
    for(let round=1;round<=20;round++){
      const base=await strictA.getDrawing(diagramId),baseXml=base.document.rendering.engine.xml,beforeStats=storageStats(s.store)
      const left={xml:setCellValue(baseXml,'a','严格甲'+round),expectedRevision:base.revision,requestId:'strict-a-'+round}
      const right={xml:setCellValue(baseXml,'b','严格乙'+round),expectedRevision:base.revision,requestId:'strict-b-'+round}
      const results=await Promise.allSettled([strictA.saveEditor(diagramId,left,strictA.dataRootId),strictB.saveEditor(diagramId,right,strictB.dataRootId)])
      const fulfilled=results.filter(result=>result.status==='fulfilled'),rejected=results.filter(result=>result.status==='rejected') as PromiseRejectedResult[]
      assert.equal(fulfilled.length,1);assert.equal(rejected.length,1)
      assert.equal(rejected[0].reason.status,409);assert.equal(rejected[0].reason.code,'REVISION_CONFLICT');assert.equal(rejected[0].reason.currentRevision,base.revision+1)
      const current=await strictA.getDrawing(diagramId),afterStats=storageStats(s.store)
      assert.equal(current.revision,base.revision+1);assert.equal(afterStats.versions,beforeStats.versions+1);assert.equal(afterStats.requests,beforeStats.requests+1)
      strictRounds.push({round,winnerRevision:base.revision+1,loserCode:rejected[0].reason.code,loserCurrentRevision:rejected[0].reason.currentRevision})
    }
    const collaborativeA=new NativeDiagramService(new DiagramStore(s.root),true),collaborativeB=new NativeDiagramService(new DiagramStore(s.root),true)
    const collaborativeRounds:Array<Record<string,unknown>>=[]
    for(let round=1;round<=20;round++){
      const base=await collaborativeA.getDrawing(diagramId),baseXml=base.document.rendering.engine.xml,beforeStats=storageStats(s.store)
      const left={xml:setCellValue(baseXml,'a','协同甲'+round),expectedRevision:base.revision,requestId:'collab-a-'+round}
      const right={xml:setCellValue(baseXml,'b','协同乙'+round),expectedRevision:base.revision,requestId:'collab-b-'+round}
      const results=await Promise.allSettled([collaborativeA.saveCollaborativeEditor(diagramId,left,collaborativeA.dataRootId),collaborativeB.saveCollaborativeEditor(diagramId,right,collaborativeB.dataRootId)])
      if(results.some(result=>result.status==='rejected'))throw new Error('collaborative round '+round+' rejected: '+results.map(result=>result.status==='rejected'?result.reason?.code+':'+result.reason?.message:'ok').join('|'))
      const revisions=results.map(result=>(result as PromiseFulfilledResult<NativeDrawingRecord>).value.revision).sort((a,b)=>a-b)
      assert.deepEqual(revisions,[base.revision+1,base.revision+2])
      const current=await collaborativeA.getDrawing(diagramId),afterStats=storageStats(s.store)
      assert.equal(current.revision,base.revision+2);assert.ok(current.document.rendering.engine.xml.includes('value="协同甲'+round+'"'));assert.ok(current.document.rendering.engine.xml.includes('value="协同乙'+round+'"'))
      assert.equal(afterStats.versions,beforeStats.versions+2);assert.equal(afterStats.requests,beforeStats.requests+2)
      collaborativeRounds.push({round,revisions,merged:true})
    }
    const base=await collaborativeA.getDrawing(diagramId),sameCellA={xml:setCellValue(base.document.rendering.engine.xml,'a','同域甲'),expectedRevision:base.revision,requestId:'same-cell-a'},sameCellB={xml:setCellValue(base.document.rendering.engine.xml,'a','同域乙'),expectedRevision:base.revision,requestId:'same-cell-b'}
    const sameCell=await Promise.allSettled([collaborativeA.saveCollaborativeEditor(diagramId,sameCellA,collaborativeA.dataRootId),collaborativeB.saveCollaborativeEditor(diagramId,sameCellB,collaborativeB.dataRootId)])
    assert.equal(sameCell.filter(result=>result.status==='fulfilled').length,1)
    const mergeFailure=sameCell.find(result=>result.status==='rejected') as PromiseRejectedResult
    assert.equal(mergeFailure.reason.status,409);assert.equal(mergeFailure.reason.code,'COLLABORATION_CONFLICT')
    const afterConflict=await collaborativeA.getDrawing(diagramId)
    assert.equal(afterConflict.revision,base.revision+1)
    const stats=storageStats(s.store)
    assert.equal(stats.revision,62);assert.equal(stats.versions,62);assert.equal(stats.requests,62);assert.equal(stats.distinctRequests,62);assert.equal(stats.duplicateVersions,0);assert.equal(stats.integrity,'ok')
    assertContiguousHistory(s.store,62)
    recordCase('dual-client-concurrency',{roundCounts:{strictCAS:20,collaborativeIndependentCells:20,sameCellConflict:1},strictRounds,collaborativeRounds,sameCellConflict:{code:mergeFailure.reason.code,currentRevision:mergeFailure.reason.currentRevision,finalRevision:afterConflict.revision},finalRevision:stats.revision,storage:stats,assertions:['20/20 strict same-base races had exactly one committed write and one 409 REVISION_CONFLICT','20/20 collaborative independent-cell races produced two ordered revisions and retained both edits','durable revisions are contiguous with no missing confirmed write','same-cell collaborative concurrency is an explicit COLLABORATION_CONFLICT, never a silent last-writer overwrite']})
  }finally{await cleanup(s.directory)}
})

test('真实 SQLite 中过期幂等回执不得回退客户端基准或提前清除冲突草稿',async()=>{
  const s=await setupCanvas('flymind-task-013-stale-receipt-'),repo=new SqliteDraftRepository(join(s.directory,'drafts.sqlite')),transport=new ServiceTransport(s.service)
  try{
    const session=await NativeSaveSession.open(sessionOptions(s.service,transport,repo))
    transport.mode='drop-after'
    await session.edit(setCellValue(session.snapshot().latestXML,'a','原请求已确认'))
    await assert.rejects(session.flush(),(error:unknown)=>((error as NativeApiError).status===0))
    assert.equal((await s.service.getDrawing(diagramId)).revision,2,'drop-after must have committed before the response was lost')
    const committed=await s.service.getDrawing(diagramId)
    const competing={xml:setCellValue(committed.document.rendering.engine.xml,'b','另一窗口后续确认'),expectedRevision:2,requestId:'stale-competing-write'}
    const advanced=await s.service.saveEditor(diagramId,competing,s.service.dataRootId)
    assert.equal(advanced.revision,3)
    transport.mode='online'
    await assert.rejects(session.retry(),(error:unknown)=>{const failure=error as NativeApiError;return failure.code==='REVISION_CONFLICT'&&failure.currentRevision===3})
    assert.equal(session.snapshot().status,'conflict');assert.equal(session.snapshot().baseRevision,2);assert.equal(session.snapshot().dirty,false);assert.equal(session.snapshot().backedUp,true)
    const drafts=await repo.list({diagramId})
    assert.equal(drafts.length,1,'the acknowledged-but-stale local state must remain explicitly recoverable')
    assert.equal(drafts[0].inflight,undefined);assert.equal(drafts[0].baseRevision,2)
    const current=await s.service.getDrawing(diagramId)
    assert.equal(current.revision,3);assert.ok(current.document.rendering.engine.xml.includes('value="原请求已确认"'));assert.ok(current.document.rendering.engine.xml.includes('value="另一窗口后续确认"'))
    const stats=storageStats(s.store)
    assert.equal(stats.versions,3);assert.equal(stats.requests,3);assert.equal(stats.duplicateVersions,0)
    recordCase('stale-idempotent-receipt',{roundCounts:{targetedRegression:1},retryConflict:{code:'REVISION_CONFLICT',currentRevision:3},session:{status:session.snapshot().status,baseRevision:session.snapshot().baseRevision,draftsRetained:drafts.length},storage:stats,assertions:['historical idempotent receipt revision 2 was not mistaken for current revision 3','strict local session surfaced a diagnosable conflict and retained the draft even though its XML matched the confirmed request','both confirmed writes remain in the current SQLite document']})
    await session.close()
  }finally{transport.releaseHung();repo.close();await cleanup(s.directory)}
})

test('删除后迟到写和重启重放不复活；显式恢复后旧 CAS 冲突，永久删除保留墓碑',async()=>{
  const s=await setupCanvas('flymind-task-013-delete-')
  try{
    const first=await s.service.getDrawing(diagramId)
    const committedRequest={xml:setCellValue(first.document.rendering.engine.xml,'a','已确认后删除'),expectedRevision:1,requestId:'delete-committed-receipt'}
    const committed=await s.service.saveEditor(diagramId,committedRequest,s.service.dataRootId)
    assert.equal(committed.revision,2)
    const lateRequest={xml:setCellValue(committed.document.rendering.engine.xml,'b','删除前旧快照'),expectedRevision:1,requestId:'delete-late-write'}
    await s.store.delete(diagramId,2,s.service.dataRootId)
    const deletedStats=storageStats(s.store)
    assert.equal(deletedStats.deleted,true)
    const rejectedLate:string[]=[]
    for(let round=1;round<=20;round++){
      const request={...lateRequest,requestId:'delete-late-'+round}
      await assert.rejects(s.service.saveEditor(diagramId,request,s.service.dataRootId),(error:unknown)=>((error as {status?:number}).status===410))
      rejectedLate.push(request.requestId)
    }
    await assert.rejects(s.service.saveEditor(diagramId,committedRequest,s.service.dataRootId),(error:unknown)=>((error as {status?:number}).status===410),'even an existing receipt must not resurrect a deleted row')
    assert.deepEqual(storageStats(s.store),deletedStats,'20 late writes and a receipt replay must not change deleted durable state')
    const restarted=new NativeDiagramService(new DiagramStore(s.root),true)
    await assert.rejects(restarted.saveEditor(diagramId,committedRequest,restarted.dataRootId),(error:unknown)=>((error as {status?:number}).status===410),'service restart must preserve deletion and receipt fencing')
    assert.deepEqual(storageStats(s.store),deletedStats)
    const trash=(await s.store.listTrash()).find(item=>item.id===diagramId)!
    const restored=await s.store.restoreStored(diagramId,trash.revision,trash.deletedAt,s.service.dataRootId)
    assert.equal(restored.revision,3)
    await assert.rejects(s.service.saveEditor(diagramId,lateRequest,s.service.dataRootId),(error:unknown)=>{const failure=error as {status?:number;currentRevision?:number;code?:string};return failure.status===409&&failure.currentRevision===3&&failure.code==='REVISION_CONFLICT'})
    await s.store.delete(diagramId,3,s.service.dataRootId)
    await assert.rejects(s.store.delete(diagramId,2,s.service.dataRootId),(error:unknown)=>((error as {status?:number}).status===409),'a delete retried after a newer delete/restore lifecycle must not be misreported as freshly successful')
    await s.store.delete(diagramId,3,s.service.dataRootId)
    const secondTrash=(await s.store.listTrash()).find(item=>item.id===diagramId)!
    const restoredAgain=await s.store.restoreStored(diagramId,secondTrash.revision,secondTrash.deletedAt,s.service.dataRootId)
    assert.equal(restoredAgain.revision,4)
    const beforePurge=storageStats(s.store)
    assert.equal(beforePurge.versions,4);assert.equal(beforePurge.requests,2);assert.equal(beforePurge.duplicateVersions,0)
    await s.store.delete(diagramId,4,s.service.dataRootId)
    const finalTrash=(await s.store.listTrash()).find(item=>item.id===diagramId)!
    await s.store.purge(diagramId,finalTrash.revision,finalTrash.deletedAt,s.service.dataRootId)
    await assert.rejects(s.service.saveEditor(diagramId,committedRequest,s.service.dataRootId),(error:unknown)=>((error as {status?:number}).status===410))
    await assert.rejects(s.store.createNativeDrawing(s.project,null,mutation('delete-recreate','create',s.service.dataRootId!)),(error:unknown)=>((error as {status?:number}).status===410))
    const stats=storageStats(s.store)
    assert.equal(stats.present,false);assert.equal(stats.versions,0);assert.equal(stats.integrity,'ok')
    assert.ok((await s.service.workspace()).deletedIds.includes(diagramId))
    recordCase('delete-restart-restore-tombstone',{roundCounts:{lateWritesAfterDelete:20,receiptReplays:2,restores:2,purges:1},rejectedLate,receiptReplayRejected:true,restoredRevisions:[3,4],beforePurge,afterPurge:stats,storage:{beforePurge,afterPurge:stats},assertions:['20 late pre-delete writes all failed diagnostically with 410 and added no versions/receipts','a service restart did not resurrect the deleted diagram or weaken receipt fencing','explicit restore increments revision, so stale expectedRevision writes receive 409 instead of overwriting','a stale delete from an older lifecycle now receives 409; only the identical current delete state is a no-op success','purge leaves a tombstone and cannot be bypassed by an old mutation receipt']})
  }finally{await cleanup(s.directory)}
})
