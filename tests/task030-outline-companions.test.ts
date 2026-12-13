import test from 'node:test'
import assert from 'node:assert/strict'
import {identifyImportCandidates,type ImportCandidate} from '../src/drawing/services/import-files'
import {mindmapMarkdown} from '../src/drawing/services/export-outline'
import type {DiagramContent} from '../src/drawing/core/model'

const mindmap:DiagramContent={schemaVersion:1,id:'mind-source',title:'计划',kind:'mindmap',nodes:[
 {id:'root',label:'计划',kind:'topic'},
 {id:'design',label:'设计',kind:'topic',parentId:'root'},
 {id:'page',label:'页面',kind:'topic',parentId:'design'},
 {id:'develop',label:'开发',kind:'topic',parentId:'root'}
],edges:[],lanes:[],phases:[],groups:[]}
const markdown=mindmapMarkdown(mindmap)
const project=(content:DiagramContent=mindmap)=>({schemaVersion:3,content,rendering:{engine:{xml:'<mxfile/>'}}})
function file(name:string,value:string){const bytes=new TextEncoder().encode(value);return {file:{name,size:bytes.length,arrayBuffer:async()=>Uint8Array.from(bytes).slice().buffer},path:name}}
function at(rows:ImportCandidate[],path:string){const found=rows.find(row=>row.path===path);assert.ok(found,path);return found}

test('timestamped Markdown companions collapse to the final project in either scan order',async()=>{
 const paths={md:'exports/计划_20261212-101112-001.md',json:'exports/计划_20261212-101112-002.json',project:'exports/计划_20261212-101112-003.project.json'}
 const make=()=>[file(paths.md,markdown),file(paths.json,JSON.stringify(mindmap)),file(paths.project,JSON.stringify(project()))]
 for(const files of [make(),make().reverse()]){
  const rows=await identifyImportCandidates(files),projectRow=at(rows,paths.project),jsonRow=at(rows,paths.json),mdRow=at(rows,paths.md)
  assert.equal(projectRow.status,'ready');assert.equal(projectRow.format,'project')
  assert.equal(jsonRow.status,'duplicate');assert.equal(jsonRow.preferredItemId,projectRow.itemId)
  assert.equal(mdRow.status,'duplicate');assert.equal(mdRow.preferredItemId,projectRow.itemId)
 }
 const plain=await identifyImportCandidates([file('exports/计划.md',markdown),file('exports/计划.project.json',JSON.stringify(project()))])
 assert.equal(at(plain,'exports/计划.md').status,'duplicate')
 assert.equal(at(plain,'exports/计划.md').preferredItemId,at(plain,'exports/计划.project.json').itemId)
})

test('different parent directories keep Markdown and JSON independently selectable',async()=>{
 const rows=await identifyImportCandidates([file('a/计划.md',markdown),file('b/计划.json',JSON.stringify(mindmap))])
 assert.equal(at(rows,'a/计划.md').status,'ready');assert.equal(at(rows,'b/计划.json').status,'ready')
})

test('a different sibling order or tree keeps the Markdown selectable',async()=>{
 const reordered:DiagramContent={...mindmap,nodes:[mindmap.nodes[0],mindmap.nodes[3],mindmap.nodes[1],mindmap.nodes[2]]}
 const rows=await identifyImportCandidates([file('same/计划.md',markdown),file('same/计划.json',JSON.stringify(reordered))])
 assert.equal(at(rows,'same/计划.md').status,'ready');assert.equal(at(rows,'same/计划.json').status,'ready')
 const flattened:DiagramContent={...mindmap,nodes:mindmap.nodes.map(node=>node.id==='page'?{...node,parentId:'root'}:node)}
 const treeRows=await identifyImportCandidates([file('tree/计划.md',markdown),file('tree/计划.json',JSON.stringify(flattened))])
 assert.equal(at(treeRows,'tree/计划.md').status,'ready');assert.equal(at(treeRows,'tree/计划.json').status,'ready')
})

test('conflicting same-name business sources keep the Markdown selectable',async()=>{
 const changed:DiagramContent={...mindmap,nodes:mindmap.nodes.map(node=>node.id==='design'?{...node,label:'改动'}:node)}
 const rows=await identifyImportCandidates([
  file('conflict/计划.md',markdown),
  file('conflict/计划.json',JSON.stringify(mindmap)),
  file('conflict/计划.project.json',JSON.stringify(project(changed)))
 ])
 assert.equal(at(rows,'conflict/计划.json').status,'conflict')
 assert.equal(at(rows,'conflict/计划.project.json').status,'conflict')
 assert.equal(at(rows,'conflict/计划.md').status,'ready')
})

test('distinct same-name mindmap sources are ambiguous and keep the Markdown selectable',async()=>{
 const other:DiagramContent={...mindmap,id:'other-source'}
 const rows=await identifyImportCandidates([
  file('amb/计划_20261212-101112-001.md',markdown),
  file('amb/计划_20261212-101112-002.json',JSON.stringify(mindmap)),
  file('amb/计划_20261212-101112-003.json',JSON.stringify(other))
 ])
 assert.equal(at(rows,'amb/计划_20261212-101112-002.json').status,'ready')
 assert.equal(at(rows,'amb/计划_20261212-101112-003.json').status,'ready')
 assert.equal(at(rows,'amb/计划_20261212-101112-001.md').status,'ready')
})

test('lossy Markdown and invalid mindmap business sources are not swallowed',async()=>{
 const formatted:DiagramContent={...mindmap,nodes:mindmap.nodes.map(node=>node.id==='design'?{...node,label:'**重点**'}:node)}
 const formattedMarkdown=mindmapMarkdown(formatted)
 const lossy=await identifyImportCandidates([file('loss/计划.md',formattedMarkdown),file('loss/计划.json',JSON.stringify(formatted))])
 assert.ok(at(lossy,'loss/计划.md').warnings?.some(w=>/行内格式/.test(w)))
 assert.equal(at(lossy,'loss/计划.md').status,'ready')
 const invalid:DiagramContent={...mindmap,nodes:[...mindmap.nodes,{id:'other-root',label:'另一根',kind:'topic'}]}
 const illegal=await identifyImportCandidates([file('bad/计划.md',markdown),file('bad/计划.json',JSON.stringify(invalid))])
 assert.equal(at(illegal,'bad/计划.md').status,'ready')
})

test('byte-identical Markdown copies keep byte dedupe and resolve to the same business target',async()=>{
 const rows=await identifyImportCandidates([
  file('a/计划.md',markdown),
  file('b/计划.md',markdown),
  file('b/计划.json',JSON.stringify(mindmap))
 ]),json=at(rows,'b/计划.json')
 assert.equal(json.status,'ready')
 assert.equal(at(rows,'a/计划.md').status,'duplicate');assert.equal(at(rows,'a/计划.md').preferredItemId,json.itemId)
 assert.equal(at(rows,'b/计划.md').status,'duplicate');assert.equal(at(rows,'b/计划.md').preferredItemId,json.itemId)
})

test('Markdown alone remains selectable',async()=>{
 const rows=await identifyImportCandidates([file('only/计划.md',markdown)])
 assert.equal(rows.length,1);assert.equal(rows[0].status,'ready');assert.equal(rows[0].format,'content')
})

test('malformed JSON and unrelated filenames cannot suppress a valid outline',async()=>{
 const rows=await identifyImportCandidates([
  file('计划.md',markdown),file('计划.json','{"schemaVersion":'),
  file('独立备份.json',JSON.stringify(mindmap))
 ])
 assert.equal(at(rows,'计划.md').status,'ready')
 assert.equal(at(rows,'计划.json').status,'unsupported')
 assert.equal(at(rows,'独立备份.json').status,'ready')
})

test('identical outline copies linked to distinct projects never pick one by scan order',async()=>{
 const files=[file('a/计划.md',markdown),file('b/计划.md',markdown),
  file('a/计划.json',JSON.stringify(mindmap)),file('b/计划.json',JSON.stringify({...mindmap,id:'other'}))]
 for(const selection of [files,[...files].reverse()]){
  const rows=await identifyImportCandidates(selection)
  assert.equal(rows.filter(row=>row.status==='ready').length,3)
  assert.equal(rows.filter(row=>row.path.endsWith('.md')&&row.status==='ready').length,1)
 }
})

test('a byte copy of a JSON file matches a local Markdown by its own path',async()=>{
 const json=JSON.stringify(mindmap)
 const rows=await identifyImportCandidates([file('a/副本.json',json),file('b/计划.json',json),file('b/计划.md',markdown)])
 assert.equal(at(rows,'b/计划.md').preferredItemId,at(rows,'a/副本.json').itemId)
 assert.equal(rows.filter(row=>row.status==='ready').length,1)
})
