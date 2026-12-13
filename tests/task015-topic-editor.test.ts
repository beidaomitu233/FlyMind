import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DOMImplementation} from '@xmldom/xmldom'
import {TopicEditor,readMindmapCollapsedIds} from '../src/drawing/engine/drawio-host/topic-editing'

function styleSet(style:string|undefined,key:string,value:string|null){
 const parts=(style??'').split(';').filter(part=>part&&!part.startsWith(key+'='))
 if(value!==null)parts.push(`${key}=${value}`)
 return parts.join(';')+';'
}
function fixture(){
 const doc=new DOMImplementation().createDocument(null,'root',null)
 const element=(attrs:Record<string,string>)=>{const value=doc.createElement('UserObject');for(const [k,v] of Object.entries(attrs))value.setAttribute(k,v);return value}
 const rootLayer:any={id:'1'}
 const title:any={id:'title',value:element({fmRole:'title',fmDocumentId:'fixture',fmKind:'mindmap',fmOrientation:'horizontal'})}
 const makeNode=(id:string,businessId:string,label:string,x:number,y:number,parentId?:string,kind='topic')=>({id,parent:rootLayer,vertex:true,visible:true,collapsed:false,geometry:{x,y,width:180,height:56,clone(){return {...this,clone:this.clone}}},style:'rounded=1;fontSize=16;fillColor=#eef0ff;',value:element({fmType:'node',fmRole:'main',fmKind:kind,fmId:businessId,label,...(parentId?{fmParentId:parentId}:{})})})
 const root=makeNode('cell-root','root','中心',0,0)
 const branch=makeNode('cell-a','a','分支',280,0,'root')
 const child=makeNode('cell-a1','a1','子分支',560,0,'a')
 const sibling=makeNode('cell-b','b','另一分支',280,140,'root')
 const note=makeNode('cell-note','note1','说明',560,180,undefined,'note')
 const controlledPart=(id:string,role:string,text:string,fontSize:number)=>({id,parent:root,vertex:true,visible:true,geometry:{x:0,y:0,width:160,height:24,clone(){return {...this,clone:this.clone}}},style:`text;fontSize=${fontSize};fontColor=#3c4cad;fillColor=none;strokeColor=none;`,value:element({fmType:'node',fmRole:role,fmId:'root',label:text})})
 const rootTitle=controlledPart('cell-root:field:title','title','中心',16),rootBody=controlledPart('cell-root:field:body','body','说明正文',13)
 const makeEdge=(id:string,source:any,target:any)=>({id,parent:rootLayer,edge:true,visible:true,source,target,value:element({fmType:'decoration',fmRole:'parent-edge',fmChildId:target.value.getAttribute('fmId')})})
 const edgeA=makeEdge('edge-a',root,branch),edgeA1=makeEdge('edge-a1',branch,child),edgeB=makeEdge('edge-b',root,sibling)
 const cells:any={title,'cell-root':root,'cell-root:field:title':rootTitle,'cell-root:field:body':rootBody,'cell-a':branch,'cell-a1':child,'cell-b':sibling,'cell-note':note,'edge-a':edgeA,'edge-a1':edgeA1,'edge-b':edgeB}
 const transactions:string[]=[],visibility:string[]=[],collapses:string[]=[],edited:string[]=[],styleCalls:string[]=[]
 let selection:any[]=[branch],counter=0,refreshCount=0,focusCount=0
 const container:any={isConnected:true,classList:{contains:(name:string)=>name==='geDiagramContainer'},contains:(target:any)=>!!target.inside,focus:()=>focusCount++}
 const model:any={
  cells,
  beginUpdate:()=>transactions.push('begin'),endUpdate:()=>transactions.push('end'),
  setGeometry(cell:any,geometry:any){cell.geometry=geometry},
  setVisible(cell:any,visible:boolean){cell.visible=visible;visibility.push(`${cell.id}:${visible}`)},
  setCollapsed(cell:any,collapsed:boolean){cell.collapsed=collapsed;collapses.push(`${cell.id}:${collapsed}`)},
  isVisible:(cell:any)=>cell.visible!==false,
  isCollapsed:(cell:any)=>cell.collapsed===true
 }
 const graph:any={
  container,isEnabled:()=>true,getModel:()=>model,
  getSelectionModel:()=>({addListener(){}}),getSelectionCells:()=>selection,
  setSelectionCell:(cell:any)=>{selection=[cell]},setSelectionCells:(next:any[])=>{selection=[...next]},
  setCellStyles(key:string,value:string|null,targets:any[]){for(const cell of targets)cell.style=styleSet(cell.style,key,value);styleCalls.push(`${key}:${value}:${targets.length}`)},
  startEditingAtCell(cell:any){edited.push(cell.id)},scrollCellToVisible(){},refresh(){refreshCount++},
  insertVertex(parent:any,_id:any,value:any,x:number,y:number,width:number,height:number,style:string){const cell={id:'new-cell-'+(++counter),parent,value,vertex:true,visible:true,collapsed:false,geometry:{x,y,width,height,clone(){return {...this,clone:this.clone}}},style};cells[cell.id]=cell;return cell},
  insertEdge(parent:any,_id:any,value:any,source:any,target:any){const edge={id:'new-edge-'+(++counter),parent,value,edge:true,visible:true,source,target};cells[edge.id]=edge;return edge}
 }
 const runtime:any={document:{implementation:new DOMImplementation()},crypto:{randomUUID:()=>`uuid-${++counter}`}}
 const errors:Error[]=[],editor=new TopicEditor(runtime,error=>errors.push(error),()=>{})
 editor.setGraph(graph)
 return {editor,graph,model,root,rootTitle,rootBody,branch,child,sibling,note,edgeA,edgeA1,edgeB,cells,transactions,visibility,collapses,edited,styleCalls,errors,getSelection:()=>selection,setSelection:(value:any[])=>{selection=value},refreshCount:()=>refreshCount,focusCount:()=>focusCount}
}

test('read-only preview fits both axes without changing the graph or its selection',()=>{
 const f=fixture(),{graph,editor}=f
 const selection=f.getSelection()
 const view={scale:1,setScale(value:number){this.scale=value}}
 const area=graph.container
 graph.view=view
 graph.getGraphBounds=()=>({x:800,y:600,width:1000*view.scale,height:500*view.scale})
 for(const [width,height,expected] of [[1024,124,0.2],[324,600,0.3],[1400,800,1]]){
  Object.assign(area,{clientWidth:width,clientHeight:height})
  editor.fitPreview()
  const box=graph.getGraphBounds()
  assert.equal(view.scale,expected)
  assert.equal(box.x-area.scrollLeft,(width-box.width)/2)
  assert.equal(box.y-area.scrollTop,(height-box.height)/2)
 }
 area.clientHeight=0
 editor.fitPreview()
 assert.equal(view.scale,1)
 assert.deepEqual(f.transactions,[])
 assert.deepEqual(f.getSelection(),selection)
 assert.equal(f.focusCount(),0)
})

test('locating a node from the outline selects it without stealing keyboard focus',()=>{
 const f=fixture()
 f.editor.selectNode('a')
 assert.deepEqual(f.getSelection(),[f.branch])
 assert.equal(f.focusCount(),0)
})

test('branch folding hides the whole nested business subtree and incident edges in one undoable transaction',()=>{
 const f=fixture()
 assert.equal(f.editor.setBranchCollapsed('a',true),true)
 assert.deepEqual(f.transactions,['begin','end'])
 assert.equal(f.branch.collapsed,true)
 assert.equal(f.root.visible,true);assert.equal(f.branch.visible,true)
 assert.equal(f.child.visible,false);assert.equal(f.edgeA1.visible,false)
 assert.equal(f.edgeA.visible,true);assert.equal(f.sibling.visible,true);assert.equal(f.edgeB.visible,true)
 assert.deepEqual(f.editor.collapsedTopicIds(),['a'])
 assert.equal(f.editor.setBranchCollapsed('a',false),false)
 assert.equal(f.child.visible,true);assert.equal(f.edgeA1.visible,true)
 assert.deepEqual(f.editor.collapsedTopicIds(),[])
})
test('nested folded branches remain hidden after the outer branch expands',()=>{
 const f=fixture()
 f.editor.setBranchCollapsed('root',true)
 f.editor.setBranchCollapsed('a',true)
 assert.equal(f.sibling.visible,false)
 f.editor.setBranchCollapsed('root',false)
 assert.equal(f.branch.visible,true);assert.equal(f.sibling.visible,true)
 assert.equal(f.child.visible,false);assert.equal(f.edgeA1.visible,false)
})
test('fold reconciliation repairs stale visibility without creating an undo transaction',()=>{
 const f=fixture()
 f.editor.setBranchCollapsed('a',true)
 f.transactions.length=0
 f.child.visible=true;f.edgeA1.visible=true
 assert.equal(f.editor.reconcileMindmapBranchVisibility(),true)
 assert.equal(f.child.visible,false);assert.equal(f.edgeA1.visible,false)
 assert.deepEqual(f.transactions,[])
 assert.equal(f.refreshCount(),1)
})
test('empty or unknown branches reject before mutation',()=>{
 const f=fixture()
 assert.throws(()=>f.editor.setBranchCollapsed('root'.replace('root','missing'),true),{code:'NODE_NOT_FOUND'})
 const leaf=fixture();leaf.setSelection([leaf.child])
 assert.throws(()=>leaf.editor.setBranchCollapsed('a1',true),{code:'NO_BRANCH_CHILDREN'})
 assert.deepEqual(leaf.transactions,[])
})
test('inserting into a folded branch expands it in the same transaction and starts editing a visible topic',()=>{
 const f=fixture()
 f.editor.setBranchCollapsed('a',true)
 f.transactions.length=0;f.edited.length=0
 f.setSelection([f.branch])
 f.editor.insert('child')
 assert.deepEqual(f.transactions,['begin','end'])
 assert.equal(f.branch.collapsed,false)
 const created=Object.values(f.cells).find((cell:any)=>cell.vertex&&cell.id.startsWith('new-cell-')) as any
 assert.ok(created);assert.equal(created.visible,true);assert.deepEqual(f.edited,[created.id])
 assert.equal(created.value.getAttribute('fmParentId'),'a')
})
test('multi-select styling changes only native style keys for all selected business nodes in one transaction',()=>{
 const f=fixture()
 assert.equal(f.editor.selectNodes(['root','a','note1']),3)
 const before=[f.root.value.getAttribute('fmId'),f.branch.value.getAttribute('fmKind'),f.note.value.getAttribute('fmType')]
 assert.deepEqual(f.editor.applyStyleToSelection({fillColor:'#ff0000',strokeColor:'#112233',fontColor:'#445566',fontSize:18}),['root','a','note1'])
 assert.deepEqual(f.transactions,['begin','end'])
 for(const cell of [f.root,f.branch,f.note]){assert.match(cell.style,/fillColor=#ff0000/);assert.match(cell.style,/strokeColor=#112233/);assert.match(cell.style,/fontColor=#445566/);assert.match(cell.style,/fontSize=18/)}
 assert.match(f.rootTitle.style,/fontSize=18/);assert.match(f.rootBody.style,/fontSize=15/)
 for(const part of [f.rootTitle,f.rootBody]){assert.match(part.style,/fontColor=#445566/);assert.doesNotMatch(part.style,/fillColor=#ff0000/);assert.doesNotMatch(part.style,/strokeColor=#112233/)}
 assert.deepEqual([f.root.value.getAttribute('fmId'),f.branch.value.getAttribute('fmKind'),f.note.value.getAttribute('fmType')],before)
 assert.throws(()=>f.editor.applyStyleToSelection({fillColor:'red'}),{code:'INVALID_STYLE'})
})
test('batch styling ignores decorations and validates range before mutation',()=>{
 const f=fixture()
 f.setSelection([f.edgeA])
 assert.throws(()=>f.editor.applyStyleToSelection({fontSize:9}),{code:'INVALID_STYLE'})
 assert.throws(()=>f.editor.applyStyleToSelection({fontSize:16}),{code:'SELECT_STYLE_TARGETS'})
 assert.equal(f.edgeA.style,undefined)
})
test('fifty continuous Tab/Enter inserts create unique connected topics without collisions',()=>{
 const f=fixture(),started=Date.now()
 for(let i=0;i<50;i++)f.editor.insert(i%2?'sibling':'child')
 const created=Object.values(f.cells).filter((cell:any)=>cell.vertex&&String(cell.id).startsWith('new-cell-')) as any[]
 assert.equal(created.length,50)
 assert.equal(new Set(created.map(cell=>cell.value.getAttribute('fmId'))).size,50)
 const parentEdges=Object.values(f.cells).filter((cell:any)=>cell.edge&&String(cell.id).startsWith('new-edge-')) as any[]
 assert.equal(parentEdges.length,50)
 for(const edge of parentEdges){assert.ok(edge.source?.vertex);assert.ok(edge.target?.vertex);assert.equal(edge.target.value.getAttribute('fmParentId'),edge.source.value.getAttribute('fmId'))}
 for(let i=0;i<created.length;i++)for(let j=i+1;j<created.length;j++){const a=created[i].geometry,b=created[j].geometry;assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y)}
 assert.equal(f.transactions.length,100)
 assert.ok(Date.now()-started<1000,`50 continuous inserts should stay fast in the fixed adapter, took ${Date.now()-started}ms`)
})
test('IME composition, keyCode 229 and key repeat never create topics; a real Tab still does',()=>{
 const f=fixture(),target:any={inside:true,classList:{contains:()=>false},closest:()=>null}
 const key=(extra:Record<string,unknown>)=>{let prevented=false;f.editor.keydown({target,key:'Tab',defaultPrevented:false,ctrlKey:false,metaKey:false,altKey:false,shiftKey:false,preventDefault:()=>{prevented=true},stopImmediatePropagation:()=>{},...extra} as any);return prevented}
 const before=Object.keys(f.cells).length
 assert.equal(key({isComposing:true}),false)
 assert.equal(key({isComposing:false,keyCode:229}),false)
 assert.equal(key({isComposing:false,repeat:true}),false)
 assert.equal(Object.keys(f.cells).length,before)
 assert.equal(key({isComposing:false}),true)
 assert.ok(Object.keys(f.cells).length>before)
})
test('collapsed state is read back from persisted native XML and annotation cells remain selectable',()=>{
 const xml='<mxfile><diagram><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><UserObject id="cell-root" fmType="node" fmRole="main" fmKind="topic" fmId="root" label="根"><mxCell vertex="1" parent="1" collapsed="1"/></UserObject><UserObject id="cell-child" fmType="node" fmRole="main" fmKind="topic" fmId="child" fmParentId="root" label="子"><mxCell vertex="1" parent="1" visible="0"/></UserObject></root></mxGraphModel></diagram></mxfile>'
 assert.deepEqual(readMindmapCollapsedIds(xml),['root'])
 assert.deepEqual(readMindmapCollapsedIds(xml.replace('collapsed="1"','collapsed="true"')),['root'])
 assert.deepEqual(readMindmapCollapsedIds('<broken'),[])
 const f=fixture()
 f.editor.editNode('note1')
 assert.deepEqual(f.edited,['cell-note'])
})
