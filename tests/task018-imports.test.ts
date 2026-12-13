import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import Database from 'better-sqlite3'
import {deflateRawSync} from 'node:zlib'
import {zipSync,strToU8} from 'fflate'
import {DiagramStore} from '../server/store'
import {NativeDiagramService} from '../server/application/native-diagrams'
import {NativeImportService} from '../server/application/native-imports'
import {nativeIdentity} from '../server/document-record'
import {extractContent} from '../src/drawing/core/layers'
import {sampleFor} from '../src/drawing/core/samples'
import {identifyImportCandidates,splitDrawioPages,type ImportCandidate} from '../src/drawing/services/import-files'
import {xmindOutlines,markdownOutline} from '../src/drawing/services/import-outline'

const content=extractContent(sampleFor('flowchart'))
function file(name:string,value:string|Uint8Array){const bytes=typeof value==='string'?new TextEncoder().encode(value):value;return {file:{name,size:bytes.length,arrayBuffer:async()=>Uint8Array.from(bytes).slice().buffer},path:name}}
function xmindFile(name:string,sheets:unknown[]){const zip=zipSync({'content.json':strToU8(JSON.stringify(sheets))});return file(name,zip)}
async function setup(){const dir=await mkdtemp(join(tmpdir(),'flymind-t018-')),store=new DiagramStore(join(dir,'data'));await store.init();const native=new NativeDiagramService(store,true);return {dir,store,native,imports:new NativeImportService(native),root:native.dataRootId!}}
async function cleanup(dir:string){assert.ok(resolve(dir).startsWith(resolve(tmpdir())+sep)&&dir.includes('flymind-t018-'));await rm(dir,{recursive:true,force:true,maxRetries:6,retryDelay:100})}
function count(store:DiagramStore){const db=new Database(store.databasePath,{readonly:true});try{return (db.prepare('SELECT count(*) n FROM diagrams').get() as {n:number}).n}finally{db.close()}}
const commitItem=(row:ImportCandidate,target:{groupId:string|null}={groupId:null},batchId='b')=>({batchId,itemId:row.itemId,requestId:'r_'+row.itemId,source:{format:row.format!,data:row.data!,...(row.format==='drawio'?{title:(row.name.replace(/\.(drawio|xml)$/i,'')+(row.part?.kind==='page'?' · '+(row.part.title||'第'+(row.part.index+1)+'页'):'')).slice(0,160)}:{})},target})
const model=(label:string)=>`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="${label}" vertex="1" parent="1"><mxGeometry x="10" y="10" width="100" height="60" as="geometry"/></mxCell></root></mxGraphModel>`
const page=(name:string,label:string)=>`<diagram name="${name}">${model(label)}</diagram>`
const packed=(label:string)=>deflateRawSync(Buffer.from(encodeURIComponent(model(label)))).toString('base64')

test('XMind multi-sheet files yield one selectable row per sheet with stable distinct identities',async()=>{
 const input=xmindFile('book.xmind',[{title:'需求',rootTopic:{title:'需求中心',children:{attached:[{title:'分支'}]}}},{title:'设计',rootTopic:{title:'设计中心'}},{rootTopic:{title:'无名表'}}])
 const rows=await identifyImportCandidates([input])
 assert.equal(rows.length,3);assert.ok(rows.every(r=>r.status==='ready'))
 assert.deepEqual(rows.map(r=>r.part?.index),[0,1,2]);assert.deepEqual(rows.map(r=>r.part?.title),['需求','设计',undefined])
 assert.equal(new Set(rows.map(r=>r.itemId)).size,3);assert.equal(new Set(rows.map(r=>r.sourceId)).size,3)
 const decoded=rows.map(r=>JSON.parse(Buffer.from(r.data!,'base64').toString('utf8')))
 assert.deepEqual(decoded.map(c=>c.title),['需求中心','设计中心','无名表'])
 assert.match(decoded[0].id,/^xmind_[a-f0-9]{40}_s0$/);assert.match(decoded[2].id,/_s2$/)
 assert.deepEqual(decoded[0].nodes.map((n:any)=>[n.label,n.parentId]),[['需求中心',undefined],['分支','topic_0']])
 // Scanning the same file again reproduces identical identities, so retries collapse.
 const again=await identifyImportCandidates([input])
 assert.deepEqual(again.map(r=>r.itemId),rows.map(r=>r.itemId));assert.deepEqual(again.map(r=>r.data),rows.map(r=>r.data))
})

test('single-sheet XMind conversion stays byte-identical to the long-standing format',async()=>{
 const sheet={rootTopic:{title:'中心',children:{attached:[{title:'分支'}]}}}
 const digest='ab'.repeat(32),[conversion]=xmindOutlines(Uint8Array.from(zipSync({'content.json':strToU8(JSON.stringify([sheet]))})),digest)
 assert.equal(conversion.part,undefined);assert.equal(conversion.warnings.length,0)
 assert.equal(conversion.content.id,'xmind_'+digest.slice(0,40))
 assert.equal(JSON.stringify(conversion.content),JSON.stringify({schemaVersion:1,id:'xmind_'+digest.slice(0,40),title:'中心',kind:'mindmap',nodes:[{id:'topic_0',label:'中心',kind:'topic'},{id:'topic_1',label:'分支',kind:'topic',parentId:'topic_0'}],edges:[],lanes:[],phases:[],groups:[]}))
})

test('XMind loss hints are per-sheet and cover only actually detected items',async()=>{
 const rich={title:'富',rootTopic:{title:'中心',structureClass:'org.xmind.ui.logic.right',style:{properties:{}},notes:{plain:{content:'注'}},labels:['重要'],markers:[{markerId:'priority-1'}],href:'https://example.com',image:{src:'x'},boundaries:[{id:'b'}],children:{attached:[{title:'子',notes:{plain:{content:'二'}}}]}}}
 const sheetJson={...rich,relationships:[{id:'r1',end1Id:'a',end2Id:'b'}],theme:{id:'t'}}
 const sheets=[sheetJson,{title:'净',rootTopic:{title:'干净',children:{attached:[{title:'无'}]}}}]
 const rows=await identifyImportCandidates([xmindFile('loss.xmind',sheets)])
 assert.equal(rows.length,2)
 const joined=rows[0].warnings!.join('\n')
 assert.match(joined,/1 条关系线不保留/);assert.match(joined,/2 处备注或标注不保留/);assert.match(joined,/1 处主题标签不保留/);assert.match(joined,/1 处图标标记/);assert.match(joined,/1 处超链接或附件不保留/);assert.match(joined,/1 处图片不保留/);assert.match(joined,/1 处边界框或概要不保留/);assert.match(joined,/主题与样式设置不保留/);assert.match(joined,/布局结构/)
 assert.equal(rows[1].warnings,undefined,JSON.stringify(rows[1].warnings))
})

test('XMind sheets over the parts budget are rejected as one unsupported row instead of splitting',async()=>{
 const rows=await identifyImportCandidates([xmindFile('huge.xmind',Array.from({length:51},(_,i)=>({rootTopic:{title:'表'+i}})))])
 assert.equal(rows.length,1);assert.equal(rows[0].status,'unsupported');assert.match(rows[0].reason!,/51 张工作表/)
 assert.equal((await identifyImportCandidates([xmindFile('empty.xmind',[])]))[0].status,'unsupported')
})

test('multi-sheet XMind commits as independent editable diagrams and retries never duplicate',async()=>{
 const s=await setup()
 try{
  const rows=await identifyImportCandidates([xmindFile('book.xmind',[{title:'一',rootTopic:{title:'中心一'}},{title:'二',rootTopic:{title:'中心二'}}])])
  const before=count(s.store)
  const first=await s.imports.commitItem(commitItem(rows[0],{groupId:null},'book'),s.root),second=await s.imports.commitItem(commitItem(rows[1],{groupId:null},'book'),s.root)
  assert.equal(first.status,'imported');assert.equal(second.status,'imported');assert.notEqual(nativeIdentity(first.record.document).id,nativeIdentity(second.record.document).id)
  assert.equal(count(s.store),before+2)
  const retry1=await s.imports.commitItem(commitItem(rows[0],{groupId:null},'book2'),s.root),retry2=await s.imports.commitItem(commitItem(rows[1],{groupId:null},'book2'),s.root)
  assert.equal(retry1.status,'duplicate');assert.equal(retry2.status,'duplicate');assert.equal(count(s.store),before+2)
  const id=nativeIdentity(first.record.document).id,edited=await s.native.patchContent(id,{expectedRevision:1,requestId:'post-import-edit',operations:[{op:'update_node',id:'topic_0',changes:{label:'改后'}}]},s.root)
  assert.equal(edited.revision,2)
 }finally{await cleanup(s.dir)}
})

test('Markdown warnings cover multiple H1, missing H1, inline formatting and task states without altering content',async()=>{
 const plain=markdownOutline('# 计划\n## 设计\n- 页面','plan.md','ab'.repeat(32))
 assert.deepEqual(plain.warnings,[])
 const merged=markdownOutline('# 一\n# 二\n## 三','m.md','ab'.repeat(32))
 assert.deepEqual(merged.warnings,['含 2 个一级标题，已用文件名作为根主题，各一级标题保持同级'])
 assert.equal(merged.content.title,'m')
 assert.deepEqual(merged.content.nodes.map(n=>[n.label,n.parentId]),[
  ['m',undefined],['一','topic_0'],['二','topic_0'],['三','topic_2']
 ])
 const noH1=markdownOutline('## 子节\n- 项','notes.md','ab'.repeat(32))
 assert.ok(noH1.warnings.some(w=>/未含一级标题/.test(w)));assert.equal(noH1.content.nodes[0].label,'notes')
 const inline=markdownOutline('# 总\n- [ ] 待办\n- [x] 完成\n- [链接](https://x) 和 **重点** 与 `代码`\n- ![图](https://i)','t.md','ab'.repeat(32))
 assert.ok(inline.warnings.some(w=>/2 处任务勾选状态不保留/.test(w)),inline.warnings.join())
 assert.ok(inline.warnings.some(w=>/行内格式/.test(w)))
 // Labels keep their literal characters exactly as before; only the semantics are lost.
 assert.deepEqual(inline.content.nodes.slice(1).map(n=>n.label),['[ ] 待办','[x] 完成','[链接](https://x) 和 **重点** 与 `代码`','![图](https://i)'])
 const rows=await identifyImportCandidates([file('t.md','# 总\n- [ ] 待办')])
 assert.ok(rows[0].warnings?.some(w=>/勾选/.test(w)))
})

test('uncompressed multi-page drawio splits into per-page candidates whose bytes are valid single-page files',async()=>{
 const xml='<mxfile host="test" compressed="false">'+page('概念页','第一')+page('细节页','第二')+'</mxfile>'
 const rows=await identifyImportCandidates([file('multi.drawio',xml)])
 assert.equal(rows.length,2);assert.ok(rows.every(r=>r.status==='ready'&&r.format==='drawio'))
 assert.deepEqual(rows.map(r=>r.part?.title),['概念页','细节页'])
 const decoded=rows.map(r=>Buffer.from(r.data!,'base64').toString('utf8'))
 for(const[pageIndex,text]of decoded.entries()){
  assert.match(text,/^<mxfile/);assert.equal((text.match(/<diagram/g)??[]).length,1)
  assert.ok(text.includes(pageIndex===0?'第一':'第二'));assert.ok(!text.includes(pageIndex===0?'第二':'第一'))
  const again=splitDrawioPages(text);assert.equal(again.status,'unsplit','split pages must be valid single-page documents')
 }
 // Splitting is deterministic, so a repeated scan yields identical bytes and identities.
 const repeat=await identifyImportCandidates([file('multi.drawio',xml)])
 assert.deepEqual(repeat.map(r=>r.data),rows.map(r=>r.data));assert.deepEqual(repeat.map(r=>r.itemId),rows.map(r=>r.itemId))
 // Pretty-printed files with whitespace between pages split identically to their compact form.
 const compact='<?xml version="1.0" encoding="UTF-8"?><mxfile host="test">'+page('概念页','第一')+page('细节页','第二')+'</mxfile>'
 const pretty='<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="test">\n  '+page('概念页','第一')+'\n  '+page('细节页','第二')+'\n</mxfile>'
 const compactRows=await identifyImportCandidates([file('compact.drawio',compact)])
 const prettyRows=await identifyImportCandidates([file('pretty.drawio',pretty)])
 assert.equal(prettyRows.length,2);assert.deepEqual(prettyRows.map(r=>r.data),compactRows.map(r=>r.data),'whitespace between pages must not change split output')
 // A single-page file keeps its original bytes verbatim for fingerprint compatibility.
 const single='<mxfile host="test"><diagram name="S">'+model('单')+'</diagram></mxfile>'
 const [one]=await identifyImportCandidates([file('single.drawio',single)])
 assert.equal(one.part,undefined);assert.equal(Buffer.from(one.data!,'base64').toString('utf8'),single)
})

test('compressed and mixed multi-page drawio files split without client-side decompression',async()=>{
 const xml='<mxfile host="app"><diagram name="压缩页">'+packed('压缩')+'</diagram>'+page('普通页','普通')+'</mxfile>'
 const rows=await identifyImportCandidates([file('mixed.drawio',xml)])
 assert.equal(rows.length,2);assert.ok(rows.every(r=>r.status==='ready'))
 const first=Buffer.from(rows[0].data!,'base64').toString('utf8')
 assert.ok(first.includes('>')===true);assert.match(first,/diagram name="压缩页"/);assert.ok(!first.includes('mxGraphModel'),'compressed payload must remain packed end-to-end')
 assert.ok(Buffer.from(rows[1].data!,'base64').toString('utf8').includes('mxGraphModel'))
 // Pages whose serialized bytes are identical collapse to one candidate instead of two diagrams.
 // (Truly identical pages repeat the whole page including its name; same content under a
 // different page name is a meaningfully distinct diagram and is intentionally kept.)
 const same='<mxfile>'+page('复制','一样')+page('复制','一样')+'</mxfile>'
 const dupes=await identifyImportCandidates([file('same.drawio',same)])
 assert.equal(dupes.filter(r=>r.status==='ready').length,1);assert.equal(dupes.filter(r=>r.status==='duplicate').length,1)
 assert.match(dupes.find(r=>r.status==='duplicate')!.reason!,/完全一致/)
 const renamed='<mxfile>'+page('甲','一样')+page('乙','一样')+'</mxfile>'
 assert.equal((await identifyImportCandidates([file('renamed.drawio',renamed)])).filter(r=>r.status==='ready').length,2)
})

test('over-budget or malformed mxfile structures fall back instead of being silently split',async()=>{
 const many='<mxfile>'+Array.from({length:51},(_,i)=>page('p'+i,'x'+i)).join('')+'</mxfile>'
 const rows=await identifyImportCandidates([file('many.drawio',many)])
 assert.equal(rows.length,1);assert.equal(rows[0].status,'unsupported');assert.match(rows[0].reason!,/51 页/)
 // Not a clean all-diagram mxfile: passed through unsplit so the server reports the authoritative error.
 for(const text of ['<mxfile><diagram>'+model('一')+'</diagram><other/></mxfile>','not xml at all','<mxfile></mxfile>']){
  const [row]=await identifyImportCandidates([file('odd.drawio',text)])
  if(text==='not xml at all')assert.equal(row.status,'unsupported')
  else assert.equal(row.format,row.status==='ready'?'drawio':undefined)
 }
})

test('multi-page drawio commits as distinct titled canvas diagrams; a corrupt page fails independently',async()=>{
 const s=await setup()
 try{
  const xml='<mxfile host="test">'+page('概览','总览节点')+'<diagram name="坏页">AAAA</diagram>'+page('细节','细节节点')+'</mxfile>'
  const rows=await identifyImportCandidates([file('mixed.drawio',xml)])
  assert.equal(rows.length,3);assert.ok(rows.every(r=>r.status==='ready'))
  const before=count(s.store),results=[] as {status:string;error?:unknown}[]
  for(const row of rows){
   try{results.push({status:(await s.imports.commitItem(commitItem(row,{groupId:null},'pages'),s.root)).status})}
   catch(error){results.push({status:'error',error})}
  }
  assert.deepEqual(results.map(r=>r.status),['imported','error','imported'])
  assert.equal((results[1].error as {code:string}).code,'IMPORT_NATIVE_INVALID')
  assert.equal(count(s.store),before+2)
  // Previews report the corrupt page without affecting the others.
  const previews=await Promise.allSettled(rows.map(row=>s.imports.previewItem(commitItem(row,{groupId:null},'preview'),s.root)))
  assert.equal((previews[0] as PromiseFulfilledResult<any>).value.mode,'canvas-only')
  assert.equal((previews[1] as PromiseRejectedResult).reason.code,'IMPORT_NATIVE_INVALID')
  assert.equal((previews[2] as PromiseFulfilledResult<any>).value.mode,'canvas-only')
  // Re-importing the same file does not create additional diagrams for the good pages.
  const rowsAgain=await identifyImportCandidates([file('mixed.drawio',xml)])
  const again0=await s.imports.commitItem(commitItem(rowsAgain[0],{groupId:null},'again'),s.root)
  assert.equal(again0.status,'duplicate');assert.equal(count(s.store),before+2)
  // Page titles composed by the dialog land in the imported canvas diagrams.
  const titles=results.map((_,i)=>rows[i].part?.title)
  assert.deepEqual(titles,['概览','坏页','细节'])
  const record=await s.native.getDrawing(nativeIdentity((await s.imports.commitItem(commitItem(rowsAgain[2],{groupId:null},'again2'),s.root)).record.document).id)
  assert.match(nativeIdentity(record.document).title,/细节/)
 }finally{await cleanup(s.dir)}
})

test('compressed multi-page drawio imports as editable canvases end to end',async()=>{
 const s=await setup()
 try{
  const xml='<mxfile><diagram name="一">'+packed('压缩一')+'</diagram><diagram name="二">'+packed('压缩二')+'</diagram></mxfile>'
  const rows=await identifyImportCandidates([file('packed.drawio',xml)])
  assert.equal(rows.length,2)
  const before=count(s.store)
  for(const row of rows){
   const preview=await s.imports.previewItem(commitItem(row,{groupId:null},'cp'),s.root)
   assert.equal(preview.supported,true);assert.equal(preview.mode,'canvas-only')
   const result=await s.imports.commitItem(commitItem(row,{groupId:null},'cp'),s.root);assert.equal(result.status,'imported')
   const id=nativeIdentity(result.record.document).id
   const xmlNow=(await s.native.getDrawing(id)).document.rendering.engine.xml
   assert.match(xmlNow,/压缩/)
   const saved=await s.native.saveEditor(id,{xml:xmlNow.replace(/<mxCell id="a"/,'<mxCell id="a" fillColor="#fff"'),expectedRevision:1,requestId:'edit-'+id},s.root)
   assert.equal(saved.revision,2)
  }
  assert.equal(count(s.store),before+2)
 }finally{await cleanup(s.dir)}
})

test('twenty same-source export sets scanned from one directory collapse client-side where possible',async()=>{
 const files=[] as ReturnType<typeof file>[]
 for(let i=0;i<20;i++){
  const own={...content,id:'set-'+i},project={schemaVersion:3,content:own,rendering:{engine:{xml:'<mxfile>set'+i+'</mxfile>'}}}
  files.push(file(`d${i}/drawing.json`,JSON.stringify(own)),file(`d${i}/drawing.project.json`,JSON.stringify(project)),file(`d${i}/drawing.drawio`,'<mxfile><diagram name="P">'+model('图'+i)+'</diagram></mxfile>'),file(`d${i}/drawing.png`,'not-image-bytes'))
 }
 const rows=await identifyImportCandidates(files)
 assert.equal(rows.length,80)
 assert.equal(rows.filter(r=>r.status==='unsupported').length,20,'png rows never become diagrams')
 assert.equal(rows.filter(r=>r.status==='duplicate').length,20,'content JSON collapses into its project twin')
 const ready=rows.filter(r=>r.status==='ready')
 assert.equal(ready.length,40,'20 projects + 20 drawio remain; drawio/xml association is resolved by server fingerprints')
 assert.equal(ready.filter(r=>r.format==='project').length,20);assert.equal(ready.filter(r=>r.format==='drawio').length,20)
 assert.ok(rows.filter(r=>r.status==='duplicate').every(r=>r.preferredItemId))
})

test('twenty mixed same-source sets commit into exactly twenty diagrams; retries and failures never multiply',async()=>{
 const s=await setup()
 try{
  const before=count(s.store),sets=[] as {rows:ImportCandidate[]}[]
  const files=[] as ReturnType<typeof file>[]
  for(let i=0;i<20;i++){
   const created=await s.native.create({content:{...content,id:'batch20-source-'+i},requestId:'batch20-create-'+i},s.root)
   files.push(
    file(`s${i}/drawing.project.json`,JSON.stringify(created.document)),
    file(`s${i}/drawing.json`,JSON.stringify(created.document.content)),
    file(`s${i}/drawing.drawio`,created.document.rendering.engine.xml),
    file(`s${i}/drawing.png`,'png-bytes-not-read'))
  }
  const created=count(s.store)
  const rows=await identifyImportCandidates(files)
  assert.equal(rows.length,80)
  // Every convertible row is committed in scan order — including rows the client already
  // marked as duplicates — because the server must defend the same invariant even when a
  // caller bypasses client-side selection.
  const results=new Map<string,Map<string,string>>()
  for(const row of rows.filter(r=>r.data)){
   const result=await s.imports.commitItem(commitItem(row,{groupId:null},'twenty'),s.root)
   const key=row.path.split('/')[0],list=results.get(key)??new Map<string,string>();list.set(row.format!,nativeIdentity(result.record.document).id+':'+result.status);results.set(key,list)
  }
  assert.equal(results.size,20)
  for(const[,set]of results){
   const ids=[...set.values()]
   assert.equal(new Set(ids.map(v=>v.split(':')[0])).size,1,'each set converges to one diagram')
   assert.deepEqual(ids.map(v=>v.split(':')[1]).sort(),['duplicate','duplicate','imported'])
  }
  assert.equal(count(s.store),created+20,'exactly twenty new diagrams for twenty same-source sets')
  // A full retry of the batch creates nothing new.
  for(const row of rows.filter(r=>r.data)){
   const retry=await s.imports.commitItem(commitItem(row,{groupId:null},'twenty-retry'),s.root)
   assert.equal(retry.status,'duplicate',row.path)
  }
  assert.equal(count(s.store),created+20)
  // Bad files in the same scan fail per row without touching neighbours.
  const badRows=await identifyImportCandidates([file('broken/corrupt.json','{"schemaVersion":1'),file('broken/ok.json',JSON.stringify({...content,id:'batch20-good'})),file('broken/bad.drawio','<mxfile><diagram>AAAA</diagram></mxfile>')])
  assert.equal(badRows[0].status,'unsupported')
  await assert.rejects(s.imports.commitItem(commitItem(badRows[2],{groupId:null},'badmix'),s.root),(e:{code:string})=>e.code==='IMPORT_NATIVE_INVALID')
  const good=await s.imports.commitItem(commitItem(badRows[1],{groupId:null},'badmix'),s.root)
  assert.equal(good.status,'imported');assert.equal(count(s.store),created+21)
  const sets2=sets;void sets2
 }finally{await cleanup(s.dir)}
},)

test('import preview surfaces read-only font supply diagnostics that match renderer enforcement',async()=>{
 const s=await setup()
 try{
  const styled=(family:string)=>'<mxfile><diagram name="P"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="字" vertex="1" parent="1" style="rounded=1;fontFamily='+family+';fontSize=14;"><mxGeometry x="10" y="10" width="100" height="60" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>'
  const input=(xml:string,key:string)=>({batchId:'fonts',itemId:key,requestId:'r_'+key,source:{format:'drawio' as const,data:Buffer.from(xml).toString('base64'),title:'字体'},target:{groupId:null}})
  const beforePreviews=count(s.store)
  const unsupported=await s.imports.previewItem(input(styled('Comic Sans MS'),'comic'),s.root)
  const codes=unsupported.diagnostics.map(d=>d.code)
  assert.ok(codes.includes('IMPORT_FONT_UNSUPPORTED'),JSON.stringify(unsupported.diagnostics))
  assert.match(unsupported.diagnostics.find(d=>d.code==='IMPORT_FONT_UNSUPPORTED')!.message,/Comic Sans MS/)
  assert.match(unsupported.diagnostics.find(d=>d.code==='IMPORT_FONT_UNSUPPORTED')!.message,/拒绝/)
  const aliased=await s.imports.previewItem(input(styled('Microsoft YaHei'),'yahei'),s.root)
  assert.ok(aliased.diagnostics.some(d=>d.code==='IMPORT_FONT_SUBSTITUTED'&&/Microsoft YaHei/.test(d.message)&&/Noto Sans CJK SC/.test(d.message)))
  assert.ok(!aliased.diagnostics.some(d=>d.code==='IMPORT_FONT_UNSUPPORTED'))
  const pinned=await s.imports.previewItem(input(styled('Noto Sans CJK SC'),'noto'),s.root)
  assert.ok(!pinned.diagnostics.some(d=>d.code.startsWith('IMPORT_FONT')))
  // The same warning applies to full project sources, since their XML travels with them.
  const created=await s.native.create({content:{...content,id:'font-project-source'},requestId:'font-project-create'},s.root)
  const xml=created.document.rendering.engine.xml.replace(/fontFamily=[^;"]+/, 'fontFamily=Comic Sans MS')
  const project={...created.document,rendering:{...created.document.rendering,engine:{...created.document.rendering.engine,xml}}}
  const preview=await s.imports.previewItem({batchId:'fonts',itemId:'project',requestId:'r_project',source:{format:'project',data:Buffer.from(JSON.stringify(project)).toString('base64')},target:{groupId:null}},s.root)
  assert.ok(preview.diagnostics.some(d=>d.code==='IMPORT_FONT_UNSUPPORTED'))
  // Previews are read-only: the only new diagram is the one explicitly created above.
  assert.equal(count(s.store),beforePreviews+1)
 }finally{await cleanup(s.dir)}
})
