import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DOMImplementation} from '@xmldom/xmldom'
import {TopicEditor,installTopicEditing,parseIndentedTopics} from '../src/drawing/engine/drawio-host/topic-editing'

test('indentation preserves all nonblank lines and attaches each to its nearest less-indented predecessor',()=>{
 assert.deepEqual(parseIndentedTopics('  业务\r\n    第一项\r\n\t\t子项\r\n    第二项\r\n\r\n  验收'),[
  {label:'业务',parentIndex:null},{label:'第一项',parentIndex:0},{label:'子项',parentIndex:1},{label:'第二项',parentIndex:0},{label:'验收',parentIndex:null}])
 assert.equal(parseIndentedTopics('单行\n'),undefined)
 assert.throws(()=>parseIndentedTopics(Array.from({length:101},(_,i)=>String(i)).join('\n')),{code:'PASTE_TOO_MANY_TOPICS'})
 assert.throws(()=>parseIndentedTopics('x\n'+'长'.repeat(501)),{code:'PASTE_TOPIC_TOO_LONG'})
 assert.throws(()=>parseIndentedTopics('x\n含\u0000控制符'),{code:'PASTE_INVALID_TEXT'})
 assert.deepEqual(parseIndentedTopics('主题😀\n子项'),[{label:'主题😀',parentIndex:null},{label:'子项',parentIndex:null}])
 assert.throws(()=>parseIndentedTopics(Array.from({length:33},(_,i)=>' '.repeat(i)+'x').join('\n')),{code:'PASTE_TOO_DEEP'})
})
function fixture(kind='mindmap'){
 const doc=new DOMImplementation().createDocument(null,'root',null),element=(attrs:Record<string,string>)=>{const value=doc.createElement('UserObject');for(const [k,v] of Object.entries(attrs))value.setAttribute(k,v);return value}
 const root:any={id:'1'},title:any={id:'title',value:element({fmRole:'title',fmDocumentId:'fixture',fmKind:kind,fmOrientation:'horizontal'})},anchor:any={id:'root',parent:root,vertex:true,geometry:{x:0,y:0,width:200,height:60},style:'rounded=1;',value:element({fmType:'node',fmRole:'main',fmKind:'topic',fmId:'root'})},existing:any={id:'old',parent:root,vertex:true,geometry:{x:280,y:0,width:200,height:60},value:element({fmType:'node',fmRole:'main',fmKind:'topic',fmId:'old',fmParentId:'root'})}
 const cells:any={title,root:anchor,old:existing},added:any[]=[],edges:any[]=[],transactions:string[]=[],errors:string[]=[];let selection=[anchor],counter=0
 const container:any={isConnected:true,classList:{contains:(name:string)=>name==='geDiagramContainer'},contains:(target:any)=>target.inside,focus:()=>{}}
 const model:any={cells,beginUpdate:()=>transactions.push('begin'),endUpdate:()=>transactions.push('end')}
 const graph:any={container,isEnabled:()=>true,getModel:()=>model,getSelectionModel:()=>({addListener(){}}),getSelectionCells:()=>selection,setSelectionCell:(cell:any)=>{selection=[cell]},scrollCellToVisible(){},insertVertex:(parent:any,_id:any,value:any,x:number,y:number,width:number,height:number,style:string)=>{const cell={id:'new-'+(++counter),parent,value,vertex:true,geometry:{x,y,width,height},style};cells[cell.id]=cell;added.push(cell);return cell},insertEdge:(_parent:any,_id:any,value:any,source:any,target:any)=>{const edge={value,source,target};edges.push(edge);return edge}}
 const runtime:any={document:{implementation:new DOMImplementation()},crypto:{randomUUID:()=>`id-${++counter}`}}
 const editor=new TopicEditor(runtime,e=>errors.push(e.message),()=>{});editor.setGraph(graph)
 const paste=(text:string,options:{types?:string[];files?:any[];input?:boolean;inside?:boolean;clipboard?:boolean}={})=>{
  let prevented=false,stopped=false
  const target:any={inside:options.inside??true,classList:{contains:()=>false},closest:()=>options.input?{}:null,parentNode:options.clipboard?container:undefined,contentEditable:options.clipboard?'true':'false'}
  const event:any={target,defaultPrevented:false,clipboardData:{types:options.types??['text/plain'],files:options.files??[],getData:()=>text},preventDefault:()=>{prevented=true},stopImmediatePropagation:()=>{stopped=true}}
  editor.paste(event);return {prevented,stopped}
 }
 return {editor,graph,anchor,existing,model,added,edges,transactions,errors,paste}
}
test('multi-line paste creates the complete connected tree in one transaction without overlapping existing nodes',()=>{
 const f=fixture(),event=f.paste('一\n  一甲\n    一甲子\n  一乙\n二',{clipboard:true})
 assert.deepEqual(event,{prevented:true,stopped:true});assert.deepEqual(f.transactions,['begin','end']);assert.equal(f.added.length,5);assert.equal(f.edges.length,5)
 assert.deepEqual(f.added.map(n=>n.value.getAttribute('label')),['一','一甲','一甲子','一乙','二'])
 assert.deepEqual(f.edges.map(e=>e.source),[f.anchor,f.added[0],f.added[1],f.added[0],f.anchor])
 for(const [index,edge] of f.edges.entries()){
  assert.equal(edge.target,f.added[index]);assert.equal(edge.value.getAttribute('fmChildId'),f.added[index].value.getAttribute('fmId'))
  assert.equal(f.added[index].value.getAttribute('fmParentId'),edge.source.value.getAttribute('fmId'))
 }
 const all=[f.anchor,f.existing,...f.added];for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++){const a=all[i].geometry,b=all[j].geometry;assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y)}
 assert.deepEqual(f.errors,[])
})
test('single line, editing controls, HTML, images and draw.io clipboard fall through unchanged',()=>{
 for(const item of [
  {text:'单行'}, {text:'一\n二',input:true}, {text:'一\n二',types:['text/plain','text/html']},
  {text:'一\n二',types:['text/plain','image/png']}, {text:'一\n二',files:[{}]},
  {text:'<mxGraphModel>\n<root/>\n</mxGraphModel>'}, {text:'一\n二',inside:false}
 ]){const f=fixture(),event=f.paste(item.text,item);assert.deepEqual(event,{prevented:false,stopped:false});assert.equal(f.added.length,0)}
 const flow=fixture('flowchart');assert.equal(flow.paste('一\n二').prevented,false);assert.equal(flow.added.length,0)
 const disabled=fixture();disabled.graph.isEnabled=()=>false;assert.equal(disabled.paste('一\n二').prevented,false);assert.equal(disabled.added.length,0)
 const editing=fixture();editing.graph.isEditing=()=>true;assert.equal(editing.paste('一\n二',{clipboard:true}).prevented,false);assert.equal(editing.added.length,0)
})
test('oversize paste is rejected before any graph mutation and does not fall through to a partial native paste',()=>{
 const f=fixture(),event=f.paste(Array.from({length:101},(_,i)=>`行${i}`).join('\n'))
 assert.deepEqual(event,{prevented:true,stopped:true});assert.equal(f.added.length,0);assert.deepEqual(f.transactions,[]);assert.match(f.errors[0],/100/)
})
test('vertical layout avoids occupied nodes and the overall business node limit is enforced before mutation',()=>{
 const vertical=fixture();vertical.model.cells.title.value.setAttribute('fmOrientation','vertical');vertical.existing.geometry={x:0,y:140,width:200,height:60}
 assert.equal(vertical.paste('一\n二').prevented,true);assert.ok(vertical.added[0].geometry.x>=vertical.existing.geometry.x+vertical.existing.geometry.width);assert.equal(vertical.added[0].geometry.y,140)
 const full=fixture();for(let i=0;i<497;i++)full.model.cells['extra-'+i]={id:'extra-'+i,value:full.anchor.value,vertex:true,geometry:{x:1000+i*250,y:0,width:200,height:60}}
 assert.equal(full.paste('一\n二').prevented,true);assert.equal(full.added.length,0);assert.deepEqual(full.transactions,[]);assert.match(full.errors[0],/500/)
})
test('installation registers keyboard and paste handlers only once per native window',()=>{
 const listeners:string[]=[],prototype:any={init(){},selectCellForEvent(){}}
 const runtime:any={Graph:{prototype},document:{addEventListener:(type:string)=>listeners.push(type)}}
 const a=installTopicEditing(runtime,()=>{}),b=installTopicEditing(runtime,()=>{})
 assert.equal(a,b);assert.deepEqual(listeners,['keydown','paste'])
})
