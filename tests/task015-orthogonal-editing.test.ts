import {test} from 'node:test'
import assert from 'node:assert/strict'
import {installOrthogonalEditing} from '../src/drawing/engine/drawio-host/orthogonal-editing'

function harness(){
 const segment={name:'segment'},orth={name:'orth'},transactions:string[]=[],styles:string[]=[]
 const model={beginUpdate:()=>transactions.push('begin'),endUpdate:()=>transactions.push('end')}
 const graph={getModel:()=>model,setCellStyles(key:string,value:string|null,cells:any[]){styles.push(`${key}:${value}:${cells.length}`)}}
 const businessNode={value:{getAttribute:(name:string)=>name==='fmType'?'node':null}}
 const businessEdge={value:{getAttribute:(name:string)=>name==='fmType'?'edge':null},source:businessNode,target:businessNode}
 let requestedStyle:unknown,terminalChanged=0,pointsChanged=0,lastIncludeEdges:boolean|undefined
 const handler:any={
  state:{cell:businessEdge,style:{noEdgeStyle:'1'},absolutePoints:[{x:0,y:0},{x:0,y:120}]},
  isSource:false,isTarget:false,
  getPreviewPoints(){return ['native']},
  convertPoint(point:any){return {...point}},
  clonePreviewState(){return {cell:this.state.cell,style:{...this.state.style}}},
  changePoints(){pointsChanged++;return this.state.cell},
  changeTerminalPoint(){terminalChanged++;return {detached:true}}
 }
 const prototype:any={
  removeCells(cells:any[],includeEdges?:boolean){lastIncludeEdges=includeEdges;return cells},
  createEdgeHandler(_state:any,style:unknown){requestedStyle=style;return handler}
 }
 const runtime:any={Graph:{prototype},mxEdgeStyle:{SegmentConnector:segment,OrthConnector:orth}}
 installOrthogonalEditing(runtime)
 return {segment,orth,transactions,styles,graph,businessNode,businessEdge,handler,prototype,runtime,requestedStyle:()=>requestedStyle,terminalChanged:()=>terminalChanged,pointsChanged:()=>pointsChanged,lastIncludeEdges:()=>lastIncludeEdges}
}

test('business edge terminal dragging is blocked before a dangling edge can be produced',()=>{
 const f=harness(),created=f.prototype.createEdgeHandler.call(f.graph,f.handler.state,f.orth)
 assert.equal(created.changeTerminalPoint(),f.businessEdge)
 assert.equal(f.terminalChanged(),0)
})
test('decoration edge terminal editing keeps native behavior and installation is idempotent',()=>{
 const f=harness()
 installOrthogonalEditing(f.runtime)
 const decoration={value:{getAttribute:()=>null},source:{},target:{}}
 const state={cell:decoration,style:{},absolutePoints:[{x:0,y:0},{x:10,y:0}]}
 const created=f.prototype.createEdgeHandler.call(f.graph,state,f.orth)
 assert.equal(created.changeTerminalPoint().detached,true)
 assert.equal(f.terminalChanged(),1)
})
test('dragging a straight orthogonal business segment creates implicit movable bend points',()=>{
 const f=harness(),created=f.prototype.createEdgeHandler.call(f.graph,f.handler.state,f.orth)
 assert.equal(f.requestedStyle(),f.segment)
 const points=created.getPreviewPoints({x:72,y:48})
 assert.equal(points.length,4)
 assert.equal(points[0].x,0);assert.equal(points.at(-1).x,0)
 assert.equal(points[1].x,72);assert.equal(points[2].x,72)
 assert.ok(points[0].y>0&&points[0].y<points[3].y)
 for(let i=1;i<points.length;i++)assert.ok(points[i].x===points[i-1].x||points[i].y===points[i-1].y,'generated bend path must remain orthogonal')
})
test('editing an explicit orthogonal path converts it to the native segment style in one model transaction',()=>{
 const f=harness(),created=f.prototype.createEdgeHandler.call(f.graph,f.handler.state,f.orth)
 const preview=created.clonePreviewState()
 assert.equal(preview.style.noEdgeStyle,'0')
 assert.equal(preview.style.edgeStyle,'segmentEdgeStyle')
 assert.equal(created.changePoints(),f.businessEdge)
 assert.deepEqual(f.transactions,['begin','end'])
 assert.equal(f.pointsChanged(),1)
 assert.deepEqual(f.styles,['noEdgeStyle:null:1','edgeStyle:segmentEdgeStyle:1'])
})
test('business-node removal expands edge inclusion without touching the original deletion semantics for other cells',()=>{
 const f=harness()
 const decorated={value:{getAttribute:()=>null},children:[{value:{getAttribute:(name:string)=>name==='fmType'?'node':null}}]}
 assert.equal(f.prototype.removeCells([decorated],false).length,1)
 assert.equal(f.lastIncludeEdges(),true)
 assert.equal(f.prototype.removeCells([{value:{getAttribute:()=>null}}],false).length,1)
 assert.equal(f.lastIncludeEdges(),false)
})
