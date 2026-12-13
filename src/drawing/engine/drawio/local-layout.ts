import type {DiagramContent,DiagramNode} from '../../core/model'
import {attr,cellText,fail,type NativeDocument,type NativeCell} from './xml'
import {absoluteRouteBox,nativeForbiddenRegions,nativeReadonlyRoutes,inspectNativeLayout,type RouteBox} from './routing'
import {box,setBox,mainEntries,businessType,styleValue,unlocked} from './state'
import {textUnits} from './template'

const intersects=(a:RouteBox,b:RouteBox,gap=0)=>a.x<b.x+b.w+gap&&a.x+a.w>b.x-gap&&a.y<b.y+b.h+gap&&a.y+a.h>b.y-gap
const area=(a:RouteBox,b:RouteBox)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y))
const layers=(n:NativeDocument)=>mainEntries(n).filter(e=>businessType(e)==='layer')
function obstacles(n:NativeDocument,e:NativeCell,container?:NativeCell){
 const nodes=mainEntries(n).filter(x=>businessType(x)==='node'&&x.id!==e.id).map(x=>absoluteRouteBox(n,x)),headers=nativeForbiddenRegions(n).filter(x=>!x.id.startsWith(e.id+':')&&x.id!==e.id)
 const others=layers(n).filter(x=>x.id!==e.id&&x.id!==container?.id).map(x=>absoluteRouteBox(n,x))
 const routes=nativeReadonlyRoutes(n).filter(r=>r.source!==e.id&&r.target!==e.id),labels=routes.flatMap(r=>r.label?[{...r.label,id:r.id+':label'}]:[])
 const segments=routes.flatMap(r=>r.points.slice(1).map((p,i)=>({id:r.id+':segment',x:Math.min(p.x,r.points[i].x)-2,y:Math.min(p.y,r.points[i].y)-2,w:Math.abs(p.x-r.points[i].x)+4,h:Math.abs(p.y-r.points[i].y)+4})))
 return [...nodes,...headers,...others,...labels,...segments]
}
/** Exact local mirror of routing's read-only external group-title occupancy.
 * Keeping this pure lets growth compare the same geometry before it is painted. */
function externalTitleRegion(entry:NativeCell,bounds:RouteBox):RouteBox|undefined{
 if(businessType(entry)!=='layer'||attr(entry.object,'fmRole')!=='main'||styleValue(entry,'verticalLabelPosition')!=='top')return
 const font=Number(styleValue(entry,'fontSize')??19),textWidth=textUnits(cellText(entry))*font+24,width=Math.max(32,Math.min(bounds.w,textWidth)),height=font*1.5*Math.max(1,Math.ceil(textWidth/bounds.w))
 return {id:entry.id+':external-title',x:bounds.x+(bounds.w-width)/2,y:bounds.y-height-14,w:width,h:height+4}
}
function canGrow(n:NativeDocument,container:NativeCell,width:number,height:number,placingId?:string){
 const old=absoluteRouteBox(n,container),candidate={...old,w:width,h:height}
 if(width>50000||height>50000)return false
 const external=[...layers(n).filter(e=>e.id!==container.id),...mainEntries(n).filter(e=>businessType(e)==='node'&&e.id!==placingId&&attr(e.cell,'parent')!==container.id),...[...n.cells.values()].filter(e=>e.id!==placingId&&e.id!==container.id&&attr(e.cell,'vertex')==='1'&&attr(e.cell,'parent')==='1'&&!['node','layer'].includes(businessType(e)??''))].map(e=>absoluteRouteBox(n,e))
 // Layer bodies are not solid obstacles, but their header/external-title strips
 // are. Peer strips in inter-band gaps therefore constrain expansion just like
 // real shapes; the growing container's own moving title is handled below.
 const layerPrefixes=layers(n).filter(e=>e.id!==container.id).map(e=>e.id+':')
 for(const region of nativeForbiddenRegions(n))if(layerPrefixes.some(id=>region.id.startsWith(id)))external.push(region)
 // Architecture bands historically treat their body as a route boundary.
 // Technical logical regions do not: routes legitimately pass through their
 // translucent bodies to reach children. Their external title is different—it
 // is a solid strip outside the body—so route occupancy applies to that moving
 // strip without making ordinary child growth absorb false internal-route conflicts.
 const oldTitle=externalTitleRegion(container,old),candidateTitle=externalTitleRegion(container,candidate),band=attr(container.object,'fmArchitectureBand')==='1',routeObstacles:RouteBox[]=[]
 if(band||candidateTitle)for(const route of nativeReadonlyRoutes(n).filter(route=>route.source!==placingId&&route.target!==placingId)){
  if(route.label)routeObstacles.push({...route.label,id:route.id+':label'})
  for(let i=1;i<route.points.length;i++){const p=route.points[i-1],q=route.points[i];routeObstacles.push({id:route.id+':segment',x:Math.min(p.x,q.x)-2,y:Math.min(p.y,q.y)-2,w:Math.abs(p.x-q.x)+4,h:Math.abs(p.y-q.y)+4})}
 }
 const moving=[{before:old,after:candidate,routes:band}]
 if(oldTitle&&candidateTitle)moving.push({before:oldTitle,after:candidateTitle,routes:true})
 return moving.every(shape=>external.every(obstacle=>area(shape.after,obstacle)<=area(shape.before,obstacle)+.001)&&(!shape.routes||routeObstacles.every(obstacle=>area(shape.after,obstacle)<=area(shape.before,obstacle)+.001)))
}
/** A bounded local empty-space search. Nodes/headers/labels/saved routes remain
 * read-only obstacles; the destination container alone may grow safely. */
export function placeLocalNode(n:NativeDocument,e:NativeCell,container:NativeCell|undefined,content:DiagramContent,node:DiagramNode,horizontal:boolean){
 if(container)unlocked(n,container)
 const parentId=container?.id??'1',parentBox=container?absoluteRouteBox(n,container):{x:0,y:0,w:0,h:0},b=box(e)
 const band=container&&attr(container.object,'fmArchitectureBand')==='1',bottomPadding=band?10:24
 const start=Number(container&&styleValue(container,'startSize')||0),minX=container?(styleValue(container,'horizontal')==='0'?start+14:24):64,minY=container?(band?14:styleValue(container,'horizontal')==='0'?24:start+24):128
 const neighbors:Array<{entry:NativeCell;before:boolean;label?:string}>=content.edges.filter(edge=>edge.source===node.id||edge.target===node.id).flatMap(edge=>{const id=edge.source===node.id?edge.target:edge.source;const entry=mainEntries(n).find(e=>businessType(e)==='node'&&attr(e.object,'fmId')===id);return entry?[{entry,before:edge.target===node.id,label:edge.label}]:[]})
 const parentFallback=!neighbors.length&&!!node.parentId
 if(parentFallback){const p=mainEntries(n).find(e=>businessType(e)==='node'&&attr(e.object,'fmId')===node.parentId);if(p)neighbors.push({entry:p,before:true})}
 const neighbor=neighbors.find(x=>x.before)??neighbors[0],nb=neighbor&&absoluteRouteBox(n,neighbor.entry)
 // Mindmap auto-layout records the orientation chosen at compile time. Incremental
 // placement must use that same tree axis even when no explicit preference exists.
 const title=[...n.cells.values()].find(e=>attr(e.object,'fmType')==='decoration'&&attr(e.object,'fmRole')==='title'),savedOrientation=title?attr(title.object,'fmOrientation'):undefined
 const axisHorizontal=content.kind==='mindmap'&&savedOrientation?savedOrientation==='horizontal':horizontal
 // A node-only safe gap can still be too narrow for a native edge label. Match
 // the router's font/labelWidth budget, plus its box spacing and clearances.
 const edgeGap=Math.max(48,...neighbors.filter(x=>x.label).map(x=>Math.max(64,Math.min(180,Math.ceil(textUnits(x.label!)*13)+8))+32))
 // A node inserted into an existing forward edge cannot use the plain append
 // anchor: the successor already occupies that lane. Prefer the lateral channel
 // beside the predecessor/successor gap and penalize candidates beyond it.
 const beforeNeighbor=neighbors.find(x=>x.before),afterNeighbor=neighbors.find(x=>!x.before)
 let insertion:{axis:number;low:number;high:number;afterAxis:number;forward:boolean}|undefined
 if(beforeNeighbor&&afterNeighbor){
  const beforeBox=absoluteRouteBox(n,beforeNeighbor.entry),afterBox=absoluteRouteBox(n,afterNeighbor.entry),axisSize=axisHorizontal?b.width:b.height,crossSize=axisHorizontal?b.height:b.width
  const beforeAxis=axisHorizontal?beforeBox.x:beforeBox.y,afterAxis=axisHorizontal?afterBox.x:afterBox.y,beforeEnd=beforeAxis+(axisHorizontal?beforeBox.w:beforeBox.h),afterEnd=afterAxis+(axisHorizontal?afterBox.w:afterBox.h),forward=afterAxis>beforeAxis
  const axisParent=axisHorizontal?parentBox.x:parentBox.y,crossParent=axisHorizontal?parentBox.y:parentBox.x,innerStart=forward?beforeEnd:afterEnd,innerEnd=forward?afterAxis:beforeAxis
  const beforeCross=axisHorizontal?beforeBox.y:beforeBox.x,afterCross=axisHorizontal?afterBox.y:afterBox.x,beforeCrossEnd=beforeCross+(axisHorizontal?beforeBox.h:beforeBox.w),afterCrossEnd=afterCross+(axisHorizontal?afterBox.h:afterBox.w)
  insertion={axis:(innerStart+innerEnd-axisSize)/2-axisParent,low:Math.min(beforeCross,afterCross)-crossSize-edgeGap-crossParent,high:Math.max(beforeCrossEnd,afterCrossEnd)+edgeGap-crossParent,afterAxis:afterAxis-axisParent,forward}
 }
 // First children in a mindmap use the compiler's 96px layer spacing; once a
 // sibling exists, the sibling lane anchor below replaces this parent-only lane.
 const treeGap=parentFallback&&content.kind==='mindmap'?96:edgeGap
 const normalAnchor=nb?{x:nb.x-parentBox.x+(axisHorizontal?(neighbor!.before?nb.w+treeGap:-b.width-treeGap):0),y:nb.y-parentBox.y+(!axisHorizontal?(neighbor!.before?nb.h+treeGap:-b.height-treeGap):0)}:{x:minX,y:minY}
 let anchor=insertion?(axisHorizontal?{x:insertion.axis,y:insertion.high}:{x:insertion.high,y:insertion.axis}):normalAnchor,treeLane:number|undefined,treeCrossMinimum:number|undefined
 // Parent-only anchoring puts every added mindmap child on the parent's centreline,
 // behind siblings that already occupy the child lane. Append instead in the lane of
 // the outermost existing sibling, just beyond its cross-axis end; the obstacle
 // search below may push farther outward, but never back through the sibling group.
 if(!insertion&&parentFallback&&content.kind==='mindmap'){
  const siblings=content.nodes.filter(x=>x.id!==node.id&&x.parentId===node.parentId).flatMap(x=>{const entry=mainEntries(n).find(e=>businessType(e)==='node'&&attr(e.object,'fmId')===x.id);return entry?[{box:absoluteRouteBox(n,entry)}]:[]})
  if(siblings.length){
   const end=(box:RouteBox)=>axisHorizontal?box.y+box.h:box.x+box.w,outermost=siblings.reduce((a,b)=>end(a.box)>=end(b.box)?a:b).box
   const cross=end(outermost)+32
   anchor=axisHorizontal?{x:outermost.x-parentBox.x,y:cross-parentBox.y}:{x:cross-parentBox.x,y:outermost.y-parentBox.y}
   treeLane=axisHorizontal?anchor.x:anchor.y
   treeCrossMinimum=end(outermost)
  }
 }
 const ownBox=absoluteRouteBox(n,e),ownHeaders=nativeForbiddenRegions(n).filter(header=>header.id.startsWith(e.id+':')),fixed=obstacles(n,e,container),xs=new Set([minX,Math.max(minX,anchor.x)]),ys=new Set([minY,Math.max(minY,anchor.y)])
 const candidateGap=edgeGap>48?edgeGap:32
 for(const obstacle of fixed){for(const x of [obstacle.x+obstacle.w-parentBox.x+candidateGap,obstacle.x-parentBox.x-b.width-candidateGap])if(x>=minX)xs.add(x);for(const y of [obstacle.y+obstacle.h-parentBox.y+candidateGap,obstacle.y-parentBox.y-b.height-candidateGap])if(y>=minY)ys.add(y)}
 if(insertion){
  xs.add(Math.max(minX,normalAnchor.x));ys.add(Math.max(minY,normalAnchor.y))
  if(axisHorizontal){xs.add(Math.max(minX,insertion.axis));for(const y of [insertion.high,insertion.low])if(y>=minY)ys.add(y)}
  else{ys.add(Math.max(minY,insertion.axis));for(const x of [insertion.high,insertion.low])if(x>=minX)xs.add(x)}
 }
 // Moving sideways out of an established mindmap sibling lane only hides the node
 // behind that lane and makes the derived parent edge cut back through siblings.
 // Keep the tree-axis coordinate within a few pixels of that lane. Small inward
 // alternatives remain available because the router uses them to allocate a distinct
 // stem when the exact lane would share a long opposite-direction corridor.
 if(treeLane!==undefined){
  const laneValues=axisHorizontal?xs:ys,minimum=axisHorizontal?minX:minY,allowed=new Set([0,4,8,16,24].map(offset=>treeLane-offset).filter(value=>value>=minimum))
  for(const value of [...laneValues])if(!allowed.has(value))laneValues.delete(value)
  for(const value of allowed)laneValues.add(value)
  const crossValues=axisHorizontal?ys:xs,crossOffset=axisHorizontal?parentBox.y:parentBox.x
  if(treeCrossMinimum!==undefined)for(const value of [...crossValues])if(value+crossOffset<treeCrossMinimum)crossValues.delete(value)
 }
 // A long parent-edge stem that exactly reuses a compiled mindmap corridor is
 // legal only while neighbouring branches travel the same way. Predict the fixed
 // solver stem and reject the few candidate lanes that would conceal an opposite
 // branch. Independent stems need eight visible pixels, not merely the one-pixel
 // machine overlap tolerance; exact-lane placement remains first when safe.
 const mindmapParent=parentFallback&&content.kind==='mindmap'?nb:undefined,parentEdgeRoutes=mindmapParent?nativeReadonlyRoutes(n).filter(route=>{const entry=n.cells.get(route.id);return entry&&attr(entry.object,'fmRole')==='parent-edge'}):[]
 const oppositeStemConflict=(candidate:RouteBox)=>{
  if(!mindmapParent)return false
  const parentEnd=axisHorizontal?mindmapParent.x+mindmapParent.w:mindmapParent.y+mindmapParent.h,targetStart=axisHorizontal?candidate.x:candidate.y,gap=targetStart-parentEnd
  if(gap<=0)return false
  const stem=parentEnd+Math.min(gap/2,48),from=axisHorizontal?mindmapParent.y+mindmapParent.h/2:mindmapParent.x+mindmapParent.w/2,to=axisHorizontal?candidate.y+candidate.h/2:candidate.x+candidate.w/2,direction=Math.sign(to-from)
  if(!direction)return false
  const low=Math.min(from,to),high=Math.max(from,to)
  return parentEdgeRoutes.some(route=>route.points.some((point,index)=>{
   if(!index)return false
   const previous=route.points[index-1]
   if(!(axisHorizontal?previous.x===point.x:previous.y===point.y))return false
   const axis=axisHorizontal?previous.x:previous.y
   if(Math.abs(axis-stem)>=8)return false
   const segmentFrom=axisHorizontal?previous.y:previous.x,segmentTo=axisHorizontal?point.y:point.x
   if(segmentFrom===segmentTo)return false
   const overlap=Math.min(high,Math.max(segmentFrom,segmentTo))-Math.max(low,Math.min(segmentFrom,segmentTo))
   return overlap>1&&Math.sign(segmentTo-segmentFrom)!==direction
  }))
 }
 const bounded=(values:Set<number>,anchor:number)=>[...values].filter(Number.isFinite).sort((a,b)=>Math.abs(a-anchor)-Math.abs(b-anchor)).slice(0,treeLane===undefined?32:96)
 const cost=(point:{x:number;y:number})=>{
  let value=Math.abs(point.x-anchor.x)+Math.abs(point.y-anchor.y)
  if(insertion?.forward){const overrun=(axisHorizontal?point.x:point.y)-insertion.afterAxis;if(overrun>=0)value+=edgeGap*2+overrun}
  return value
 }
 const candidates=bounded(xs,anchor.x).flatMap(x=>bounded(ys,anchor.y).map(y=>({x,y}))).sort((a,b)=>cost(a)-cost(b)).slice(0,512)
 for(const point of candidates){
  const candidate={id:e.id,x:parentBox.x+point.x,y:parentBox.y+point.y,w:b.width,h:b.height}
  const footprint=[candidate,...ownHeaders.map(header=>({...header,x:header.x+candidate.x-ownBox.x,y:header.y+candidate.y-ownBox.y}))]
  if(Math.max(Math.abs(candidate.x),Math.abs(candidate.y),candidate.x+b.width,candidate.y+b.height)>50000||(treeCrossMinimum!==undefined&&(axisHorizontal?candidate.y:candidate.x)<treeCrossMinimum)||oppositeStemConflict(candidate)||fixed.some(obstacle=>footprint.some(shape=>intersects(shape,obstacle,8))))continue
  const width=container?Math.max(parentBox.w,point.x+b.width+24):0,height=container?Math.max(parentBox.h,point.y+b.height+bottomPadding):0
  if(container&&!canGrow(n,container,width,height,e.id))continue
  e.cell.setAttribute('parent',parentId);setBox(e,point)
  if(container&&(width!==parentBox.w||height!==parentBox.h))setBox(container,{width,height})
  return
 }
 fail('LOCAL_CONTAINER_NO_SPACE','目标附近没有不覆盖已有节点、分组标题、标签或线路的局部空位；请显式自动排版，原图未修改')
}
export function growLocalContainer(n:NativeDocument,container:NativeCell,e:NativeCell){
 const b=box(e),old=box(container),width=Math.max(old.width,b.x+b.width+24),height=Math.max(old.height,b.y+b.height+(attr(container.object,'fmArchitectureBand')==='1'?10:24))
 if(width===old.width&&height===old.height)return
 unlocked(n,container);if(!canGrow(n,container,width,height,e.id))fail('LOCAL_CONTAINER_NO_SPACE','局部分层扩容会覆盖已有对象；请显式自动排版，原图未修改')
 setBox(container,{width,height})
}
/** Existing drafts may contain old defects. Compare conflict magnitude, not just
 * code/cell IDs, so larger overlap or longer line crossings cannot hide in them. */
export function assertNoWorseLocalLayout(before:NativeDocument,after:NativeDocument){
 const metrics=(n:NativeDocument)=>{
  const nodes=mainEntries(n).filter(e=>businessType(e)==='node').map(e=>absoluteRouteBox(n,e)),routes=nativeReadonlyRoutes(n),rects=new Map([...nodes,...nativeForbiddenRegions(n),...routes.flatMap(r=>r.label?[{...r.label,id:r.id}]:[])].map(b=>[b.id,b])),result=new Map<string,number>()
  for(const issue of inspectNativeLayout(n)){
   if(issue.code==='UNREADABLE_ASPECT_RATIO')continue
   const symmetric=['NODE_OVERLAP','LABEL_OVERLAP_LABEL','OPPOSITE_ROUTE_OVERLAP'].includes(issue.code),key=issue.code+'\0'+JSON.stringify(symmetric?[...issue.cellIds].sort():issue.cellIds),a=rects.get(issue.cellIds[0]),b=rects.get(issue.cellIds[1]);let weight=a&&b?Math.max(1,area(a,b)):1
   if(issue.code==='TEXT_OVERFLOW')weight=Math.max(1,issue.detail?.deficit??1) // Clipped text is weighed by its actual pixel deficit: a patch may never trade a small historical overflow for a larger one.
   if(['ROUTE_THROUGH_SHAPE','ROUTE_THROUGH_LABEL'].includes(issue.code)&&b){const route=routes.find(r=>r.id===issue.cellIds[0]);weight=Math.max(1,route?.points.slice(1).reduce((sum,p,i)=>{const q=route.points[i];if(p.x===q.x&&p.x>b.x&&p.x<b.x+b.w)return sum+Math.max(0,Math.min(Math.max(p.y,q.y),b.y+b.h)-Math.max(Math.min(p.y,q.y),b.y));if(p.y===q.y&&p.y>b.y&&p.y<b.y+b.h)return sum+Math.max(0,Math.min(Math.max(p.x,q.x),b.x+b.w)-Math.max(Math.min(p.x,q.x),b.x));return sum},0)??1)}
   if(issue.code==='OPPOSITE_ROUTE_OVERLAP'){
    const first=routes.find(r=>r.id===issue.cellIds[0]),second=routes.find(r=>r.id===issue.cellIds[1]);let length=0
    for(let i=1;i<(first?.points.length??0);i++)for(let j=1;j<(second?.points.length??0);j++){const a=first!.points[i-1],b=first!.points[i],c=second!.points[j-1],d=second!.points[j],vertical=a.x===b.x;if(vertical&&c.x===d.x&&a.x===c.x&&Math.sign(b.y-a.y)!==Math.sign(d.y-c.y))length+=Math.max(0,Math.min(Math.max(a.y,b.y),Math.max(c.y,d.y))-Math.max(Math.min(a.y,b.y),Math.min(c.y,d.y)));else if(!vertical&&a.y===b.y&&c.y===d.y&&a.y===c.y&&Math.sign(b.x-a.x)!==Math.sign(d.x-c.x))length+=Math.max(0,Math.min(Math.max(a.x,b.x),Math.max(c.x,d.x))-Math.max(Math.min(a.x,b.x),Math.min(c.x,d.x)))}
    weight=Math.max(1,length)
   }
   result.set(key,(result.get(key)??0)+weight)
  }return result
 }
 const old=metrics(before),next=metrics(after),worsened=[...next].filter(([key,value])=>value>(old.get(key)??0)+.001)
 if(worsened.length)fail('LOCAL_LAYOUT_CONFLICT','局部修改新增或加重布局冲突；请保留原图并显式自动排版，不会移动无关人工对象: '+JSON.stringify(worsened.map(([key,value])=>({issue:key.split('\0')[0],cells:JSON.parse(key.split('\0')[1]??'[]'),weight:Math.round(value*10)/10,before:Math.round((old.get(key)??0)*10)/10}))))
}
