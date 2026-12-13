import {test} from 'node:test'
import assert from 'node:assert/strict'
import {NativeExportController,type ExportClient,type ExportView} from '../src/drawing/services/native-export-controller'
import {markdownOutline} from '../src/drawing/services/import-outline'

const target={diagramId:'diagram',dataRootId:'space',revision:7,format:'markdown' as const}
const source=markdownOutline('# 产品\n- 验证\n  - 复测\n- 交付','文件.md','ab'.repeat(32)).content
const file={filename:'产品.1.json',mediaType:'application/json',contents:JSON.stringify(source)}
function setup(exportSource:ExportClient['exportSource']){
 const views:ExportView[]=[],files:Array<{blob:Blob;name:string}>=[]
 const unexpected=async():Promise<never>=>{throw Error('Markdown 不使用渲染任务')}
 const client={exportSource,createExport:unexpected,retryExport:unexpected,exportJob:unexpected,exportFile:unexpected}
 const controller=new NativeExportController(client,v=>views.push(v),(blob,name)=>files.push({blob,name}))
 return {controller,views,files}
}

test('Markdown uses the checked revision and retries only on request',async()=>{
 let requests=0
 const {controller,views,files}=setup(async(id,input)=>{
  assert.equal(id,target.diagramId)
  assert.deepEqual(input,{expectedRevision:7,format:'json'})
  if(++requests===1)throw Error('尚未同步')
  return file
 })
 await controller.start(target)
 assert.equal(views.at(-1)?.phase,'failed')
 assert.equal(requests,1)
 assert.equal(files.length,0)
 await controller.retry()
 assert.equal(requests,2)
 assert.equal(views.at(-1)?.phase,'idle')
 assert.equal(files.length,1)
 assert.equal(files[0].name,'产品.1.md')
 assert.match(files[0].blob.type,/^text\/markdown/i)
 const imported=markdownOutline(await files[0].blob.text(),files[0].name,'ef'.repeat(32))
 assert.deepEqual(imported.content.nodes,source.nodes)
})

test('a late response after changing workspace cannot start a Markdown download',async()=>{
 let resolve!:(result:typeof file)=>void
 const pending=new Promise<typeof file>(done=>{resolve=done})
 const {controller,views,files}=setup(()=>pending)
 const started=controller.start(target)
 controller.reset()
 resolve(file)
 await started
 assert.deepEqual(files,[])
 assert.equal(views.at(-1)?.phase,'idle')
})
