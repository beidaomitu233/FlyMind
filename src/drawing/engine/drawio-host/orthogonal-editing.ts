interface Point {x:number;y:number}
interface Cell {value?:{getAttribute?:(name:string)=>string|null};source?:Cell;target?:Cell;children?:Cell[]}
interface EdgeState {cell:Cell;style:Record<string,unknown>;absolutePoints?:Array<Point|null>}
interface EdgeHandler {
  state:EdgeState
  isSource:boolean
  isTarget:boolean
  getPreviewPoints(point:Point,...args:unknown[]):Point[]
  convertPoint(point:Point,grid:boolean):Point
  clonePreviewState(...args:unknown[]):EdgeState
  changePoints(...args:unknown[]):Cell
  changeTerminalPoint(...args:unknown[]):Cell
}
interface Graph {
  createEdgeHandler(state:EdgeState,style:unknown):EdgeHandler
  removeCells(cells:Cell[],includeEdges?:boolean):Cell[]
  getModel():{beginUpdate():void;endUpdate():void}
  setCellStyles(key:string,value:string|null,cells:Cell[]):void
}
type DrawioWindow=Window&{Graph?:{prototype:Graph};mxEdgeStyle?:{SegmentConnector:unknown;OrthConnector:unknown};flyMindOrthogonalEditing?:boolean}

function isBusinessEdge(cell:Cell){return cell.value?.getAttribute?.('fmType')==='edge'&&!!cell.source&&!!cell.target}
function containsBusinessNode(cell:Cell):boolean{return cell.value?.getAttribute?.('fmType')==='node'||!!cell.children?.some(containsBusinessNode)}
function isOrthogonal(points:EdgeState['absolutePoints']){
  return !!points&&points.length>=2&&points.every((point,index)=>{
    if(!point)return false
    const previous=points[index-1]
    return !previous||Math.abs(point.x-previous.x)<0.01||Math.abs(point.y-previous.y)<0.01
  })
}

function dragStraightSegment(handler:EdgeHandler,point:Point){
  const points=handler.state.absolutePoints,first=points?.[0],last=points?.at(-1)
  if(handler.isSource||handler.isTarget||!first||!last)return
  const vertical=points!.every(p=>p&&Math.abs(p.x-first.x)<0.01)
  const horizontal=points!.every(p=>p&&Math.abs(p.y-first.y)<0.01)
  if(!vertical&&!horizontal)return
  const start=handler.convertPoint({...first},false),end=handler.convertPoint({...last},false)
  const next=handler.convertPoint({...point},false)
  const from=vertical?start.y:start.x,to=vertical?end.y:end.x
  if(Math.abs(to-from)<6)return
  const a=from+(to-from)/3,b=from+2*(to-from)/3
  return vertical?[{x:start.x,y:a},{x:next.x,y:a},{x:next.x,y:b},{x:end.x,y:b}]:[{x:a,y:start.y},{x:a,y:next.y},{x:b,y:next.y},{x:b,y:end.y}]
}

/** Uses draw.io's segment handles on saved orthogonal lines, including migrated explicit paths. */
export function installOrthogonalEditing(window:Window|null|undefined){
  const runtime=window as DrawioWindow|undefined
  const graph=runtime?.Graph?.prototype,segment=runtime?.mxEdgeStyle?.SegmentConnector
  if(!runtime||!graph||!segment||runtime.flyMindOrthogonalEditing)return
  runtime.flyMindOrthogonalEditing=true
  const remove=graph.removeCells
  graph.removeCells=function(cells,includeEdges){return remove.call(this,cells,includeEdges||!!cells?.some(containsBusinessNode))}
  const create=graph.createEdgeHandler
  graph.createEdgeHandler=function(state,style){
    if(!isBusinessEdge(state.cell))return create.call(this,state,style)
    const explicit=String(state.style.noEdgeStyle)==='1'&&String(state.style.bezier)!=='1'&&String(state.style.curved)!=='1'&&isOrthogonal(state.absolutePoints)
    const handler=create.call(this,state,explicit?segment:style)
    const detach=handler.changeTerminalPoint
    handler.changeTerminalPoint=function(...args){
      // Reconnection to another node uses connect(), while dropping in empty
      // space would create a dangling business edge that cannot be saved.
      if(isBusinessEdge(this.state.cell))return this.state.cell
      return detach.apply(this,args)
    }
    if(explicit||style===segment||style===runtime.mxEdgeStyle?.OrthConnector){
      const points=handler.getPreviewPoints
      handler.getPreviewPoints=function(point,...args){return dragStraightSegment(this,point)??points.call(this,point,...args)}
    }
    if(!explicit)return handler
    const preview=handler.clonePreviewState,change=handler.changePoints,model=this.getModel()
    handler.clonePreviewState=function(...args){
      const result=preview.apply(this,args)
      if(!this.isSource&&!this.isTarget)result.style={...result.style,noEdgeStyle:'0',edgeStyle:'segmentEdgeStyle'}
      return result
    }
    handler.changePoints=(...args)=>{
      model.beginUpdate()
      try{
        const cell=change.apply(handler,args)
        this.setCellStyles('noEdgeStyle',null,[cell])
        this.setCellStyles('edgeStyle','segmentEdgeStyle',[cell])
        return cell
      }finally{model.endUpdate()}
    }
    return handler
  }
}
