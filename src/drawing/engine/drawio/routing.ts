import{technicalDependencyPorts}from'./technical-layout'
import {readControlledEdge} from './controlled'
import {ROUTING_SUPPLY,type RoutingSupply} from './routing-supply'
import {attr,cellText,children,element,fail,parseNative,serialize,type NativeDocument,type NativeCell} from './xml'
import {box,mainEntries,businessType,geometry,setStyle,styleValue} from './state'
import {textUnits} from './template'
import {TEXT_LINE_RATIO,wrappedLineCount} from './text-fit'
import {planOuterReturns,outerReturnPort,assertOuterSeparation,oppositeBlocks,isOuterReturn} from './return-routing'
export interface RoutePoint {x:number;y:number}
export interface RouteBox {id:string;x:number;y:number;w:number;h:number}
interface LabelRect {x:number;y:number;w:number;h:number;edgeId:string}
interface RouteEdge {id:string;source?:string;target?:string;sourceConstraint?:{x:number;y:number;dir:number};targetConstraint?:{x:number;y:number;dir:number};sourceJetty?:number;targetJetty?:number;sourcePoint?:RoutePoint;targetPoint?:RoutePoint}
let supply:Promise<RoutingSupply>|undefined
async function loadSupply():Promise<RoutingSupply>{
 if(!supply)supply=(async()=>{
  if(typeof document==='undefined'){
   // A variable URL + vite-ignore isolates Node built-ins from the Vue graph.
   const filename='./routing-node'+(import.meta.url.endsWith('.ts')?'.ts':'.js')
   const adapter=await import(/* @vite-ignore */ new URL(filename,import.meta.url).href)
   return adapter.loadNodeRoutingSupply()
  }
  const directory=new URL('/drawio/js/libavoid-js/',location.origin)
  for(const [file,hash] of Object.entries(ROUTING_SUPPLY)){const response=await fetch(new URL(file,directory),{redirect:'error'});if(!response.ok)fail('ROUTING_SUPPLY_MISSING','固定路由供应缺失');const bytes=await response.arrayBuffer(),digest=await crypto.subtle.digest('SHA-256',bytes),actual=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');if(actual!==hash)fail('ROUTING_SUPPLY_HASH_MISMATCH','固定路由供应SHA256不匹配')}
  await import(/* @vite-ignore */ new URL('libavoid.min.js',directory).href)
  const global=globalThis as any,Avoid=await global.__libavoidReady;if(!Avoid||typeof Avoid.Router!=='function')fail('ROUTING_INIT_FAILED','固定libavoid初始化失败')
  await import(/* @vite-ignore */ new URL('libavoid-routing.js',directory).href)
  if(typeof global.AvoidRouting?.computeRoutes!=='function')fail('ROUTING_INIT_FAILED','固定路由API不可用')
  return {Avoid,core:global.AvoidRouting}
 })().catch(error=>{supply=undefined;throw error})
 return supply
}
export function absoluteRouteBox(n:NativeDocument,e:NativeCell):RouteBox{
 const b=box(e);let parent=attr(e.cell,'parent');const seen=new Set<string>();while(parent){if(seen.has(parent))fail('CYCLIC_PARENT','路由容器引用循环');seen.add(parent);const p=n.cells.get(parent);if(!p)break;const g=children(p.cell,'mxGeometry')[0];if(g){b.x+=Number(attr(g,'x')??0);b.y+=Number(attr(g,'y')??0)}parent=attr(p.cell,'parent')}return {id:e.id,x:b.x,y:b.y,w:b.width,h:b.height}
}
const center=(b:RouteBox):RoutePoint=>({x:b.x+b.w/2,y:b.y+b.h/2})
function meetsBox(a:RoutePoint,b:RoutePoint,r:{x:number;y:number;w:number;h:number},gap=0){
 const left=r.x-gap,right=r.x+r.w+gap,top=r.y-gap,bottom=r.y+r.h+gap
 if(a.x===b.x)return a.x>left&&a.x<right&&Math.max(a.y,b.y)>top&&Math.min(a.y,b.y)<bottom
 if(a.y===b.y)return a.y>top&&a.y<bottom&&Math.max(a.x,b.x)>left&&Math.min(a.x,b.x)<right
 // Read-only human routes may include a diagonal segment. Use its bounding
 // corridor conservatively; never let that one segment veto every label slot.
 return Math.max(a.x,b.x)>left&&Math.min(a.x,b.x)<right&&Math.max(a.y,b.y)>top&&Math.min(a.y,b.y)<bottom
}
const overlap=(a:LabelRect,b:{x:number;y:number;w:number;h:number},gap=0)=>a.x<b.x+b.w+gap&&a.x+a.w>b.x-gap&&a.y<b.y+b.h+gap&&a.y+a.h>b.y-gap
/** Containers are not solid obstacles (their children live inside). Their
 * actual header strip and document title are solid, read-only no-entry zones. */
export function nativeForbiddenRegions(n:NativeDocument):RouteBox[]{
 const result:RouteBox[]=[]
 for(const e of n.cells.values()){
  const role=attr(e.object,'fmRole'),type=businessType(e)
  if(type==='layer'&&role==='main'){const b=absoluteRouteBox(n,e),header=Number(styleValue(e,'startSize')??48);if(header>0)result.push({...b,id:e.id+':header',...(styleValue(e,'horizontal')==='0'?{w:Math.min(b.w,header)}:{h:Math.min(b.h,header)})});else if(styleValue(e,'verticalLabelPosition')==='top'){const font=Number(styleValue(e,'fontSize')??19),textWidth=textUnits(cellText(e))*font+24,width=Math.max(32,Math.min(b.w,textWidth)),height=font*1.5*Math.max(1,Math.ceil(textWidth/b.w));result.push({id:e.id+':external-title',x:b.x+(b.w-width)/2,y:b.y-height-14,w:width,h:height+4})}}
  else if(type==='decoration'&&role==='title')result.push(absoluteRouteBox(n,e))
 }
 return result
}
export interface NativeLayoutIssue {code:string;cellIds:string[];detail?:{deficit?:number;lines?:number;font?:number;width?:number;height?:number;text?:string}}
const spacingInset=(style:string,key:'spacing'|'spacingLeft'|'spacingRight'|'spacingTop'|'spacingBottom')=>{const base=Number((style.match(/(?:^|;)spacing=([^;]+)/)??[])[1]??0);if(key==='spacing')return base;const specific=(style.match(new RegExp('(?:^|;)'+key+'=([^;]+)'))??[])[1];return specific!==undefined?Number(specific):base}
/** Read-only visible-text fit for one native cell, mirroring the compile-time
 * allocation budgets. Returns undefined when the cell carries no measurable
 * fixed-box text (containers, edges themselves, empty labels). */
export function measureTextOverflow(entry:NativeCell):{lines:number;font:number;width:number;height:number;deficitHeight:number;text:string}|undefined{
 if(attr(entry.cell,'vertex')!=='1')return
 const text=cellText(entry);if(!text.trim())return
 const type=businessType(entry),role=attr(entry.object,'fmRole')??'main'
 const measurable=(type==='node'&&role==='main')||(['title','body','item','badge'].includes(role)&&type==='node')||role==='edge-label'||(type==='decoration'&&role==='title')||(type==='lane'&&role==='main')||(type==='phase'&&role==='title')
 if(!measurable)return
 const style=attr(entry.cell,'style')??'',g=children(entry.cell,'mxGeometry')[0];if(!g)return
 const width=Number(attr(g,'width')??0),height=Number(attr(g,'height')??0)
 if(!(width>0)||!(height>0)||width>50000||height>50000)return
 const font=Number((style.match(/(?:^|;)fontSize=([^;]+)/)??[])[1]??16)
 // Vertical phase headings stack glyphs inside a fixed-width html div whose
 // line height is part of the compiled contract (32.8px per character).
 if(attr(entry.object,'fmTextLayout')==='phase-vertical'){
  const need=[...text].length*32.8
  return {lines:[...text].length,font,width,height,deficitHeight:need-height,text}
 }
 const diamond=/(?:^|;)(?:shape=)?rhombus(?:;|$)/.test(style),ellipse=/(?:^|;)ellipse(?:;|$)/.test(style)&&!/(?:^|;)shape=(?!ellipse)/.test(style)
 const shapeFactor=diamond?.5:ellipse?.72:1
 const usableWidth=Math.max(font,width*shapeFactor-spacingInset(style,'spacingLeft')-spacingInset(style,'spacingRight'))
 const lines=wrappedLineCount(text,font,usableWidth)
 const need=lines*font*TEXT_LINE_RATIO
 const verticalInset=shapeFactor===1?spacingInset(style,'spacingTop')+spacingInset(style,'spacingBottom'):0
 const available=height*(diamond?.5:ellipse?.72:1)-verticalInset
 return {lines,font,width,height,deficitHeight:need-available,text}
}
function textOverflowIssues(n:NativeDocument):NativeLayoutIssue[]{
 const issues:NativeLayoutIssue[]=[]
 for(const entry of n.cells.values()){
  const fit=measureTextOverflow(entry)
  if(fit&&fit.deficitHeight>1)issues.push({code:'TEXT_OVERFLOW',cellIds:[entry.id],detail:{deficit:Math.ceil(fit.deficitHeight*10)/10,lines:fit.lines,font:fit.font,width:fit.width,height:fit.height,text:fit.text.slice(0,24)}})
 }
 return issues
}
/** Read-only machine gate for AI first layout / explicit relayout only. Manual
 * save/project does not invoke this and therefore does not rearrange drafts. */
export function inspectNativeLayout(n:NativeDocument,checkAspect=false):NativeLayoutIssue[]{
 const nodes=mainEntries(n).filter(e=>businessType(e)==='node').map(e=>absoluteRouteBox(n,e)),regions=nativeForbiddenRegions(n),byId=new Map(nodes.map(b=>[b.id,b])),issues:NativeLayoutIssue[]=[],routes=new Map<string,RoutePoint[]>(),labels:LabelRect[]=[]
 const add=(code:string,...cellIds:string[])=>issues.push({code,cellIds})
 for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++)if(overlap({...nodes[i],edgeId:''},nodes[j]))add('NODE_OVERLAP',nodes[i].id,nodes[j].id)
 for(const node of nodes)for(const region of regions)if(overlap({...node,edgeId:''},region))add('NODE_HEADER_OVERLAP',node.id,region.id)
 for(const e of n.cells.values())if(attr(e.cell,'edge')==='1'&&((attr(e.object,'fmRole')??'main')==='main'&&businessType(e)==='edge'||attr(e.object,'fmRole')==='parent-edge')){
  if(attr(e.cell,'source')===attr(e.cell,'target'))continue // Native loop is separately envelope-validated by the router.
  const occupancy=existingOccupancy(n,e,byId);if(!occupancy)continue;routes.set(e.id,occupancy.points);if(occupancy.label)labels.push(occupancy.label)
  for(let i=1;i<occupancy.points.length;i++){const a=occupancy.points[i-1],b=occupancy.points[i];if(a.x!==b.x&&a.y!==b.y)add('NON_ORTHOGONAL_ROUTE',e.id);for(const obstacle of [...nodes,...regions])if(![attr(e.cell,'source'),attr(e.cell,'target')].includes(obstacle.id)&&meetsBox(a,b,obstacle))add('ROUTE_THROUGH_SHAPE',e.id,obstacle.id)}
 }
 for(let i=0;i<labels.length;i++){
  const label=labels[i];for(const obstacle of [...nodes,...regions])if(overlap(label,obstacle))add('LABEL_OVERLAP_SHAPE',label.edgeId,obstacle.id)
  for(let j=i+1;j<labels.length;j++)if(overlap(label,labels[j]))add('LABEL_OVERLAP_LABEL',label.edgeId,labels[j].edgeId)
  for(const [id,points]of routes)if(id!==label.edgeId)for(let j=1;j<points.length;j++)if(meetsBox(points[j-1],points[j],label))add('ROUTE_THROUGH_LABEL',id,label.edgeId)
  const own=routes.get(label.edgeId)??[],distance=Math.min(...own.slice(1).map((p,j)=>{const a=own[j],dx=Math.max(label.x-Math.max(a.x,p.x),Math.min(a.x,p.x)-label.x-label.w,0),dy=Math.max(label.y-Math.max(a.y,p.y),Math.min(a.y,p.y)-label.y-label.h,0);return Math.hypot(dx,dy)}))
  if(distance>32)add('LABEL_TOO_FAR_FROM_EDGE',label.edgeId)
 }
 // Opposite arrows on one exact shared segment conceal an intermediate step.
 // Same-direction branch/merge stems (including mindmap trees) remain legal.
 const tracks=new Map<string,Array<{edgeId:string;from:number;to:number;direction:number}>>()
 for(const [edgeId,points]of routes)for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],vertical=a.x===b.x;if(!vertical&&a.y!==b.y)continue;const from=vertical?a.y:a.x,to=vertical?b.y:b.x;if(from===to)continue;const key=(vertical?'v:':'h:')+(Math.round((vertical?a.x:a.y)*1e6)/1e6),track=tracks.get(key)??[];track.push({edgeId,from:Math.min(from,to),to:Math.max(from,to),direction:Math.sign(to-from)});tracks.set(key,track)}
 for(const track of tracks.values()){track.sort((a,b)=>a.from-b.from);for(let i=0;i<track.length;i++)for(let j=i+1;j<track.length&&track[j].from<track[i].to-1;j++)if(track[i].edgeId!==track[j].edgeId&&track[i].direction!==track[j].direction){const a=n.cells.get(track[i].edgeId)!,b=n.cells.get(track[j].edgeId)!,reciprocal=attr(a.cell,'source')===attr(b.cell,'target')&&attr(a.cell,'target')===attr(b.cell,'source');if(!reciprocal)add('OPPOSITE_ROUTE_OVERLAP',track[i].edgeId,track[j].edgeId)}}
 if(checkAspect&&nodes.length>=4){const width=Math.max(...nodes.map(b=>b.x+b.w))-Math.min(...nodes.map(b=>b.x)),height=Math.max(...nodes.map(b=>b.y+b.h))-Math.min(...nodes.map(b=>b.y));if(width>1800&&width/height>3.2||height>1800&&height/width>3.2)add('UNREADABLE_ASPECT_RATIO',...nodes.map(n=>n.id))}
 issues.push(...textOverflowIssues(n))
 return issues
}
export function assertNativeLayout(n:NativeDocument,checkAspect=false){const issues=inspectNativeLayout(n,checkAspect).filter(issue=>issue.code!=='UNREADABLE_ASPECT_RATIO');if(issues.length)fail('DRAWING_LAYOUT_FAILED',JSON.stringify({issues:issues.slice(0,20),total:issues.length}))}
function polyline(source:RouteBox,target:RouteBox,bends:RoutePoint[],sourceConstraint?:{x:number;y:number},targetConstraint?:{x:number;y:number}):RoutePoint[]{
 const start=sourceConstraint?{x:source.x+sourceConstraint.x*source.w,y:source.y+sourceConstraint.y*source.h}:center(source),end=targetConstraint?{x:target.x+targetConstraint.x*target.w,y:target.y+targetConstraint.y*target.h}:center(target)
 const result=[start,...bends,end].filter((p,i,a)=>!i||p.x!==a[i-1].x||p.y!==a[i-1].y)
 // Native floating orthogonal endpoints meet the side midpoint; remove the
 // terminal-centre portion when computing label arclength positions.
 if(result.length>1){const a=result[0],b=result[1];result[0]=sourceConstraint?a:Math.abs(a.x-b.x)<=.5?{x:b.x,y:b.y>a.y?source.y+source.h:source.y}:Math.abs(a.y-b.y)<=.5?{x:b.x>a.x?source.x+source.w:source.x,y:b.y}:a;const z=result.length-1,c=result[z],d=result[z-1];result[z]=targetConstraint?c:Math.abs(c.x-d.x)<=.5?{x:d.x,y:d.y>c.y?target.y+target.h:target.y}:Math.abs(c.y-d.y)<=.5?{x:d.x>c.x?target.x+target.w:target.x,y:d.y}:c}
 return result.filter((p,i,a)=>!i||p.x!==a[i-1].x||p.y!==a[i-1].y)
}
function midpoint(points:RoutePoint[]):RoutePoint{let remaining=points.slice(1).reduce((n,p,i)=>n+Math.abs(p.x-points[i].x)+Math.abs(p.y-points[i].y),0)/2;for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],length=Math.abs(b.x-a.x)+Math.abs(b.y-a.y);if(remaining<=length)return {x:a.x+(b.x-a.x)*(length?remaining/length:0),y:a.y+(b.y-a.y)*(length?remaining/length:0)};remaining-=length}return points.at(-1)!}
// libavoid uses rectangular obstacles. A constrained point on that rectangle
// must be brought onto the painted shape along the final orthogonal segment.
function perimeterPoint(cell:NativeCell,box:RouteBox,point:RoutePoint,neighbour:RoutePoint):RoutePoint{
 const shape=/(?:^|;)(?:shape=)?(rhombus|ellipse)(?:;|$)/.exec(attr(cell.cell,'style')??'')?.[1]
 if(!shape||Number(styleValue(cell,'rotation')??0)%180)return point
 const c=center(box),vertical=Math.abs(point.x-neighbour.x)<1e-7
 const offset=vertical?(point.x-c.x)/(box.w/2):(point.y-c.y)/(box.h/2)
 if(Math.abs(offset)<1e-9)return point
 const extent=shape==='rhombus'?Math.max(0,1-Math.abs(offset)):Math.sqrt(Math.max(0,1-offset*offset))
 return vertical?{x:point.x,y:c.y+Math.sign(point.y-c.y)*extent*box.h/2}:{x:c.x+Math.sign(point.x-c.x)*extent*box.w/2,y:point.y}
}
function crossingTracks(id:string,path:RoutePoint[],routes:Map<string,RoutePoint[]>,terminals:RouteBox[]):RouteBox[]{
 const tracks:RouteBox[]=[]
 for(const [other,points] of routes){
  if(other===id)continue
  for(let i=1;i<points.length;i++){
   const a=points[i-1],b=points[i],vertical=a.x===b.x
   let intervals=[[vertical?Math.min(a.y,b.y):Math.min(a.x,b.x),vertical?Math.max(a.y,b.y):Math.max(a.x,b.x)]]
   for(const box of terminals){
    if(vertical?a.x<box.x-24||a.x>box.x+box.w+24:a.y<box.y-24||a.y>box.y+box.h+24)continue
    const lo=(vertical?box.y:box.x)-24,hi=(vertical?box.y+box.h:box.x+box.w)+24
    intervals=intervals.flatMap(([start,end])=>[[start,Math.min(lo,end)],[Math.max(hi,start),end]].filter(([p,q])=>q-p>=8))
   }
   for(const [lo,hi] of intervals){
    const track={id:other+':track:'+i+':'+lo,x:vertical?a.x-1:lo,y:vertical?lo:a.y-1,w:vertical?2:hi-lo,h:vertical?hi-lo:2}
    if(path.slice(1).some((p,j)=>(path[j].x===p.x)!==vertical&&meetsBox(path[j],p,track)))tracks.push(track)
   }
  }
 }
 return tracks
}
function routeScore(points:RoutePoint[],routes:Map<string,RoutePoint[]>,id:string,bounds?:RouteBox){
 let crossings=0,overlapLength=0,shared=0,length=0,outside=0
 const between=(v:number,a:number,b:number)=>v>Math.min(a,b)+1&&v<Math.max(a,b)-1
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],vertical=a.x===b.x
  length+=Math.abs(a.x-b.x)+Math.abs(a.y-b.y)
  if(bounds)outside+=Math.max(0,bounds.x-a.x,a.x-bounds.x-bounds.w,bounds.y-a.y,a.y-bounds.y-bounds.h)
  for(const [other,path] of routes){if(other===id)continue;for(let j=1;j<path.length;j++){
   const c=path[j-1],d=path[j],otherVertical=c.x===d.x
   if(!otherVertical&&c.y!==d.y)continue
   if(vertical!==otherVertical){if(vertical?between(a.x,c.x,d.x)&&between(c.y,a.y,b.y):between(c.x,a.x,b.x)&&between(a.y,c.y,d.y))crossings++;continue}
   const [a1,b1,c1,d1]=vertical?[a.y,b.y,c.y,d.y]:[a.x,b.x,c.x,d.x]
   if(Math.abs((vertical?a.x:a.y)-(vertical?c.x:c.y))<=1){
    const common=Math.max(0,Math.min(Math.max(a1,b1),Math.max(c1,d1))-Math.max(Math.min(a1,b1),Math.min(c1,d1)))
    if(Math.sign(b1-a1)!==Math.sign(d1-c1))overlapLength+=common
    else shared+=Math.max(0,common-32)
   }
  }}
 }
 return {cost:length+crossings*850+overlapLength*200+shared*12+outside*32+points.length*8,crossings,overlapLength,shared,outside,length}
}
/** Read-only label slots around solver segments; never computes edge routes. */
function labelDimensions(n:NativeDocument,entry:NativeCell){
 const text=readControlledEdge(n,entry)??attr(entry.object,'label')??attr(entry.cell,'value')??'',font=Number(styleValue(entry,'fontSize')??13),labelWidth=Number(styleValue(entry,'labelWidth')??180),lines=text.split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(textUnits(line)*font/Math.max(font,labelWidth-2))),0)
 // Match the conservative native occupancy used by the read-only quality gate
 // (label width + spacing, line-height + spacing), not a smaller text-only box.
 return {w:Math.max(16,labelWidth+12),h:Math.ceil(lines*font*TEXT_LINE_RATIO)+12}
}
function labelSlot(n:NativeDocument,entry:NativeCell,points:RoutePoint[],obstacles:RouteBox[],routes:Map<string,RoutePoint[]>,placed:LabelRect[]):{rect?:LabelRect;w:number;h:number}{
 const {w,h}=labelDimensions(n,entry),source=n.cells.get(attr(entry.cell,'source')??'')
 const decision=source&&attr(n.model,'fmKind')==='swimlane'&&attr(source.object,'fmKind')==='decision'
 const base=decision?points[0]:midpoint(points),candidates:Array<{rect:LabelRect;cost:number}>=[]
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],horizontal=a.y===b.y,length=Math.abs(b.x-a.x)+Math.abs(b.y-a.y)
  if(length<8)continue
  // Fixed fractions miss narrow but valid channels after a container reorder.
  // Sample obstacle interval boundaries too; this only chooses a label offset,
  // never moves a node/old edge or relaxes any clearance predicate below.
  const from=horizontal?a.x:a.y,to=horizontal?b.x:b.y,half=horizontal?w/2:h/2,positions=new Set([.5,.35,.65,.2,.8,.1,.9,.05,.95])
  const boundary=(coordinate:number)=>{const fraction=(coordinate-from)/(to-from);if(fraction>=0&&fraction<=1)positions.add(fraction)}
  for(const r of [...obstacles,...placed]){const low=horizontal?r.x:r.y,high=low+(horizontal?r.w:r.h);boundary(low-half-9);boundary(high+half+9)}
  for(const[id,route]of routes)if(id!==entry.id)for(const p of route){const coordinate=horizontal?p.x:p.y;boundary(coordinate-half-5);boundary(coordinate+half+5)}
  const fractions=[...positions].sort((a,b)=>Math.abs(a-.5)-Math.abs(b-.5)||a-b).slice(0,256)
  for(const fraction of fractions)for(const sign of [1,-1])for(const distance of [0,horizontal?h/2+8:w/2+8,horizontal?h/2+16:w/2+16,horizontal?h/2+24:w/2+24]){
   const x=a.x+(b.x-a.x)*fraction+(horizontal?0:sign*distance),y=a.y+(b.y-a.y)*fraction+(horizontal?sign*distance:0),rect={x:x-w/2,y:y-h/2,w,h,edgeId:entry.id}
   if(obstacles.some(r=>overlap(rect,r,6))||placed.some(r=>overlap(rect,r,8)))continue
   let crossed=false;for(const [id,route]of routes)if(id!==entry.id)for(let j=1;j<route.length;j++)if(meetsBox(route[j-1],route[j],rect,4)){crossed=true;break}if(crossed)continue
   candidates.push({rect,cost:Math.abs(x-base.x)+Math.abs(y-base.y)+distance*.2+(decision&&!distance?80:0)})
  }
 }
 candidates.sort((a,b)=>a.cost-b.cost||a.rect.y-b.rect.y||a.rect.x-b.rect.x)
 return {rect:candidates[0]?.rect,w,h}
}
const obsoletePorts=['exitX','exitY','exitDx','exitDy','exitPerimeter','entryX','entryY','entryDx','entryDy','entryPerimeter','sourcePort','targetPort','portConstraint','sourcePortConstraint','targetPortConstraint','portConstraintRotation','sourceJettySize','targetJettySize','noEdgeStyle','elbow','segment','libavoidRouting','direction','loopStyle','orthogonalLoop']
function parentOrigin(n:NativeDocument,e:NativeCell){const p=n.cells.get(attr(e.cell,'parent')??'');return p&&children(p.cell,'mxGeometry').length?absoluteRouteBox(n,p):{x:0,y:0}}
/** Conservative, read-only occupancy of already edited native routes and labels. */
function existingOccupancy(n:NativeDocument,e:NativeCell,byId:Map<string,RouteBox>){
 const s=byId.get(attr(e.cell,'source')??''),t=byId.get(attr(e.cell,'target')??'');if(!s||!t)return
 const origin=parentOrigin(n,e),g=geometry(e),array=children(g,'Array').find(a=>attr(a,'as')==='points'),bends=array?children(array,'mxPoint').map(p=>({x:Number(attr(p,'x')??0)+origin.x,y:Number(attr(p,'y')??0)+origin.y})):[]
 const endpoint=(b:RouteBox,prefix:string)=>({x:b.x+Number(styleValue(e,prefix+'X')??.5)*b.w,y:b.y+Number(styleValue(e,prefix+'Y')??.5)*b.h})
 const a=endpoint(s,'exit'),z=endpoint(t,'entry'),points=bends.length?[a,...bends,z]:[a,{x:a.x,y:z.y},z]
 // Existing mxGeometry.x is a normalized path position, y is normal distance.
 const fraction=(Number(attr(g,'x')??0)+1)/2,total=points.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p.x-points[i].x,p.y-points[i].y),0);let remaining=Math.max(0,Math.min(1,fraction))*total,anchor=points[0],normal={x:0,y:0}
 for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],len=Math.hypot(b.x-a.x,b.y-a.y);if(remaining<=len){anchor={x:a.x+(b.x-a.x)*(len?remaining/len:0),y:a.y+(b.y-a.y)*(len?remaining/len:0)};normal={x:len?(b.y-a.y)/len:0,y:len?-(b.x-a.x)/len:0};break}remaining-=len}
 const off=children(g,'mxPoint').find(p=>attr(p,'as')==='offset'),font=Number(styleValue(e,'fontSize')??13),text=readControlledEdge(n,e)??attr(e.object,'label')??attr(e.cell,'value')??'',width=Number(styleValue(e,'labelWidth')??Math.max(24,textUnits(text)*font)),height=Math.ceil(Math.max(1,Math.ceil(textUnits(text)*font/width))*font*TEXT_LINE_RATIO)+12,y=Number(attr(g,'y')??0)
 return {points,label:text?{edgeId:e.id,x:anchor.x+normal.x*y+Number(off&&attr(off,'x')||0)-width/2-6,y:anchor.y+normal.y*y+Number(off&&attr(off,'y')||0)-height/2,w:width+12,h:height}:undefined}
}
/** Read-only saved routes/labels for local edits; never invokes the solver. */
export function nativeReadonlyRoutes(n:NativeDocument){
 const nodes=mainEntries(n).filter(e=>businessType(e)==='node').map(e=>absoluteRouteBox(n,e)),byId=new Map(nodes.map(b=>[b.id,b]))
 return [...n.cells.values()].filter(e=>attr(e.cell,'edge')==='1'&&(businessType(e)==='edge'||attr(e.object,'fmRole')==='parent-edge')).flatMap(e=>{const occupancy=existingOccupancy(n,e,byId);return occupancy?[{id:e.id,source:attr(e.cell,'source'),target:attr(e.cell,'target'),...occupancy}]:[]})
}

/** Different orders can yield different orthogonal tracks at a split or join.
 * Retry whole-diagram layout on copies; incremental edits keep their routes. */
export async function refineSwimlaneRoutes(n:NativeDocument,edges:NativeCell[]){
 if(edges.length<2||edges.length>64)return
 const scores=(doc:NativeDocument)=>{
  const paths=new Map(nativeReadonlyRoutes(doc).map(r=>[r.id,r.points]))
  return new Map([...paths].map(([id,points])=>[id,routeScore(points,paths,id)]))
 }
 const first=scores(n),total=(values:typeof first)=>[...values.values()].reduce((sum,v)=>sum+v.crossings,0)
 let best=total(first)
 if(!best)return
 const ids=edges.map(e=>e.id),xml=serialize(n.document)
 const orders=[[...ids].reverse(),[...ids].sort((a,b)=>first.get(b)!.crossings-first.get(a)!.crossings),[...ids].sort((a,b)=>first.get(a)!.length-first.get(b)!.length),[...ids].sort((a,b)=>first.get(b)!.length-first.get(a)!.length)]
 let winner:NativeDocument|undefined
 for(const order of orders){
  const trial=parseNative(xml)
  try{await routeNativeEdges(trial,order.map(id=>trial.cells.get(id)!))}
  catch(error){if(error instanceof Error&&/^ROUTING_/.test(error.message))continue;throw error}
  const crossings=total(scores(trial))
  if(crossings>=best||inspectNativeLayout(trial).length)continue
  best=crossings;winner=trial
  if(!best)break
 }
 if(winner)for(const e of edges){
  const cell=winner.cells.get(e.id)!
  e.cell.setAttribute('style',attr(cell.cell,'style')!)
  e.cell.replaceChild(n.document.importNode(geometry(cell),true),geometry(e))
 }
}
/** Native Loop + orthogonal perimeter. Proxy points validate only
 * the free-side envelope / label occupancy; no hand-routed loop points are saved. */
function nativeLoop(b:RouteBox,obstacles:RouteBox[]){
 for(const side of ['east','west','south','north']){
  const vertical=side==='east'||side==='west',positive=side==='east'||side==='south',x=positive?1:0
  const segment=Math.min(32,(vertical?b.h:b.w)/4),start=vertical?{x:b.x+x*b.w,y:b.y+b.h/2-segment}:{x:b.x+b.w/2-segment,y:b.y+x*b.h},end=vertical?{x:start.x,y:b.y+b.h/2+segment}:{x:b.x+b.w/2+segment,y:start.y},outer=vertical?start.x+(positive?2*segment:-2*segment):start.y+(positive?2*segment:-2*segment),points=vertical?[start,{x:outer,y:start.y},{x:outer,y:end.y},end]:[start,{x:start.x,y:outer},{x:end.x,y:outer},end]
  if(obstacles.some(o=>o.id!==b.id&&points.slice(1).some((p,i)=>meetsBox(points[i],p,o,12))))continue
  return {points,style:{orthogonalLoop:'0',orthogonal:'1',loopStyle:'loopEdgeStyle',segment:String(segment),direction:side==='east'?'west':side==='west'?'east':side}}
 }
 fail('ROUTING_LOOP_NO_SPACE','原生自环周围没有安全包络')
}
/** Routes only the supplied edges. All current business shapes are obstacles. */
export async function routeNativeEdges(n:NativeDocument,affected:NativeCell[]):Promise<void>{
 if(!affected.length)return
 const nodes=mainEntries(n).filter(e=>businessType(e)==='node').map(e=>absoluteRouteBox(n,e)),vertices=[...nodes,...nativeForbiddenRegions(n)],byId=new Map(nodes.map(v=>[v.id,v]))
 if(nodes.length>500||affected.length>2000)fail('ROUTING_LIMIT','路由输入超过固定预算')
 const title=[...n.cells.values()].find(e=>attr(e.object,'fmRole')==='title'&&attr(e.object,'fmType')==='decoration'),horizontal=!!title&&attr(title.object,'fmOrientation')==='horizontal',kind=title&&attr(title.object,'fmKind'),flow=kind==='flowchart',swimlane=kind==='swimlane'
 const pin=(b:RouteBox,start:boolean)=>horizontal?{x:start?1:0,y:(Math.round(b.y+b.h/2)-b.y)/b.h,dir:start?8:4}:{x:(Math.round(b.x+b.w/2)-b.x)/b.w,y:start?1:0,dir:start?2:1}
 const side=(b:RouteBox,start:boolean)=>outerReturnPort(n,b,start,horizontal)
 const edges:RouteEdge[]=affected.map(e=>{const source=attr(e.cell,'source'),target=attr(e.cell,'target'),s=byId.get(source??''),t=byId.get(target??''),forward=(flow||kind==='technical'&&(horizontal||source&&target&&n.cells.has(source)&&n.cells.has(target)&&attr(n.cells.get(source)!.cell,'parent')===attr(n.cells.get(target)!.cell,'parent')))&&attr(e.object,'fmKind')!=='feedback'&&s&&t&&(horizontal?t.x>s.x:t.y>s.y);return {id:e.id,source,target,...((attr(e.object,'fmRole')==='parent-edge'||forward)&&s&&t?{sourceConstraint:pin(s,true),targetConstraint:pin(t,false),sourceJetty:24,targetJetty:24}:{})}})
 // Architecture layer crossings enter from the layer axis; same-row peers
 // use their facing sides. This keeps incoming and outgoing segments distinct.
 if(kind==='architecture')for(const edge of edges){const a=byId.get(edge.source??''),b=byId.get(edge.target??''),s=n.cells.get(edge.source??''),t=n.cells.get(edge.target??'');if(!a||!b||!s||!t||a.id===b.id)continue;const same=attr(s.cell,'parent')===attr(t.cell,'parent'),peer=(id:string)=>mainEntries(n).some(e=>{const source=n.cells.get(attr(e.cell,'source')??''),target=n.cells.get(attr(e.cell,'target')??'');return businessType(e)==='edge'&&!!(readControlledEdge(n,e)??cellText(e)).trim()&&source&&target&&source.id!==target.id&&[source.id,target.id].includes(id)&&attr(source.cell,'parent')===attr(target.cell,'parent')});if(!peer(s.id)&&!peer(t.id))continue;const alongX=same?Math.abs(b.x-a.x)>=Math.abs(b.y-a.y):horizontal,positive=alongX?b.x>a.x:b.y>a.y,endpoint=(box:RouteBox,start:boolean)=>alongX?{x:positive===start?1:0,y:(Math.round(box.y+box.h/2)-box.y)/box.h,dir:positive===start?8:4}:{x:(Math.round(box.x+box.w/2)-box.x)/box.w,y:positive===start?1:0,dir:positive===start?2:1};edge.sourceConstraint=endpoint(a,true);edge.targetConstraint=endpoint(b,false);edge.sourceJetty=24;edge.targetJetty=24;}
 if(kind==='technical')for(const edge of edges){const s=n.cells.get(edge.source??''),t=n.cells.get(edge.target??'');if(!s||!t)continue;const node=(e:NativeCell)=>({id:e.id,label:cellText(e),kind:'module' as const,technology:attr(e.object,'fmTechnology')}),ports=technicalDependencyPorts(node(s),node(t)),pin=(box:RouteBox,x:number,y:number)=>({x:x===0||x===1?x:(Math.round(box.x+x*box.w)-box.x)/box.w,y:y===0||y===1?y:(Math.round(box.y+y*box.h)-box.y)/box.h,dir:x===0?4:x===1?8:y===0?1:2});if(ports.exitX===undefined&&attr(s.cell,'parent')===attr(t.cell,'parent')){const a=byId.get(s.id)!,b=byId.get(t.id)!;Object.assign(ports,Math.abs(b.y-a.y)>Math.abs(b.x-a.x)?{exitX:.5,exitY:b.y>a.y?1:0,entryX:.5,entryY:b.y>a.y?0:1}:{exitX:b.x>a.x?1:0,exitY:.5,entryX:b.x>a.x?0:1,entryY:.5});}if(ports.exitX!==undefined&&ports.entryX!==undefined){edge.sourceConstraint=pin(byId.get(s.id)!,ports.exitX,ports.exitY);edge.targetConstraint=pin(byId.get(t.id)!,ports.entryX,ports.entryY);edge.sourceJetty=24;edge.targetJetty=24;}}
 // Category ports encode the canonical strip placement. When the actual
 // grouping contradicts it (a queue pulled into the storage band, a lock wedged
 // under its consumer), the fixed direction is geometrically impossible or
 // opposed to the real displacement and the solver answers degenerate straight
 // lines. Validate direction consistency plus a short clearance ray from each
 // pin; contradictory pairs fall back to positional facing pins, still solved
 // by the same orthogonal pipeline rather than hand-invented waypoints.
 if(kind==='technical'){
  const dirVec:Record<number,[number,number]>={1:[0,-1],2:[0,1],4:[-1,0],8:[1,0]}
  const pinAt=(b:RouteBox,x:number,y:number)=>({x:x===0||x===1?x:(Math.round(b.x+x*b.w)-b.x)/b.w,y:y===0||y===1?y:(Math.round(b.y+y*b.h)-b.y)/b.h,dir:x===0?4:x===1?8:y===0?1:2})
  for(const edge of edges){
   if(!edge.sourceConstraint||!edge.targetConstraint)continue
   const s=byId.get(edge.source!)!,t=byId.get(edge.target!)!,sc=edge.sourceConstraint,tc=edge.targetConstraint
   const dx=t.x+t.w/2-(s.x+s.w/2),dy=t.y+t.h/2-(s.y+s.h/2),ev=dirVec[sc.dir],nv=dirVec[tc.dir]
   let valid=ev[0]*dx+ev[1]*dy>=-4&&nv[0]*dx+nv[1]*dy<=4
   if(valid)for(const [box,pp,self,other] of[[s,sc,edge.source,edge.target],[t,tc,edge.target,edge.source]]as[RouteBox,{x:number,y:number,dir:number},string,string][]){
    const v=dirVec[pp.dir],from={x:box.x+pp.x*box.w,y:box.y+pp.y*box.h},to={x:from.x+v[0]*40,y:from.y+v[1]*40}
    if(vertices.some(o=>o.id!==self&&o.id!==other&&meetsBox(from,to,o,12))){valid=false;break}
   }
   if(!valid){
    // Bounded deterministic search: score every exit/entry side pair by
    // alignment with the real displacement, then take the first pair whose
    // short clearance rays are unobstructed. This never invents waypoints;
    // it only chooses which shape sides the orthogonal solver may use.
    const dirs=[1,2,4,8] as const
    const clear=(box:RouteBox,dir:number,self:string,other:string)=>{const v=dirVec[dir],from={x:box.x+box.w/2,y:box.y+box.h/2},px={x:dir===4?box.x:dir===8?box.x+box.w:from.x,y:dir===1?box.y:dir===2?box.y+box.h:from.y},to={x:px.x+v[0]*40,y:px.y+v[1]*40};return !vertices.some(o=>o.id!==self&&o.id!==other&&meetsBox(px,to,o,12))}
    const pairs:{exit:number,entry:number,score:number}[]=[]
    for(const exit of dirs)for(const entry of dirs){const e=dirVec[exit],nv2=dirVec[entry];pairs.push({exit,entry,score:(e[0]*dx+e[1]*dy)-(nv2[0]*dx+nv2[1]*dy)})}
    pairs.sort((a,b)=>b.score-a.score||a.exit-b.exit||a.entry-b.entry)
    const chosen=pairs.find(c=>clear(s,c.exit,edge.source!,edge.target!)&&clear(t,c.entry,edge.target!,edge.source!))??pairs[0]
    const side=(dir:number)=>dir===1?{x:.5,y:0}:dir===2?{x:.5,y:1}:dir===4?{x:0,y:.5}:{x:1,y:.5}
    const out=side(chosen.exit),inn=side(chosen.entry)
    edge.sourceConstraint=pinAt(s,out.x,out.y);edge.targetConstraint=pinAt(t,inn.x,inn.y)
   }
  }
 }
 // Converging edges pinned to the exact same fixed point of one shape cannot
 // batch (the solver rejects duplicate fixed pins) and would enter through one
 // indistinguishable spot anyway. Spread colliding pins evenly along their
 // side, ordered by the far endpoint so the ordering itself avoids crossings.
 // One shape side is a single resource: incoming and outgoing pins share it,
 // so the grouping must cover both roles in one pass.
 // Architecture layer crossings converge on wide band cards the same way:
 // spread colliding pins so the batch solver can nudge their tracks apart.
 if(kind==='technical'||kind==='architecture'){
  const groups=new Map<string,{pin:{x:number,y:number,dir:number},axis:number,id:string,box:RouteBox,vertical:boolean}[]>()
  for(const edge of edges)for(const side of['source','target'] as const){
   const pin=(side==='source'?edge.sourceConstraint:edge.targetConstraint)as {x:number,y:number,dir:number}|undefined
   const fixedId=side==='source'?edge.source:edge.target,otherId=side==='source'?edge.target:edge.source
   if(!pin||!fixedId||!otherId)continue
   const box=byId.get(fixedId),other=byId.get(otherId)
   if(!box||!other)continue
   const vertical=pin.dir===4||pin.dir===8,coord=vertical?pin.y:pin.x
   const key=fixedId+':'+pin.dir+':'+Math.round(coord*1e4)
   const list=groups.get(key)??[]
   list.push({pin,axis:vertical?other.y+other.h/2:other.x+other.w/2,id:edge.id+':'+side,box,vertical})
   groups.set(key,list)
  }
  for(const list of groups.values()){
   if(list.length<2)continue
   list.sort((a,b)=>a.axis-b.axis||(a.id<b.id?-1:1))
   list.forEach((item,i)=>{
    const fraction=Math.min(.85,Math.max(.15,.5+(i-(list.length-1)/2)*.22))
    if(item.vertical)item.pin.y=(Math.round(item.box.y+item.box.h*fraction)-item.box.y)/item.box.h
    else item.pin.x=(Math.round(item.box.x+item.box.w*fraction)-item.box.x)/item.box.w
   })
  }
 }
 for(const e of edges)if(!e.source||!e.target||!byId.has(e.source)||!byId.has(e.target))fail('ROUTING_UNSUPPORTED_EDGE','避障路由需要有效业务端点')
 const affectedIds=new Set(edges.map(e=>e.id)),routes=new Map<string,RoutePoint[]>(),placed:LabelRect[]=[]
 for(const old of mainEntries(n).filter(e=>businessType(e)==='edge'&&!affectedIds.has(e.id))){const occupancy=existingOccupancy(n,old,byId);if(occupancy){routes.set(old.id,occupancy.points);if(occupancy.label)placed.push(occupancy.label)}}
 // Existing labels are immutable visual obstacles, not merely forbidden slots
 // for the next label. Otherwise a new parallel route can run through them.
 const solverVertices=[...vertices,...placed.map(r=>({id:r.edgeId+':protected-label',x:r.x,y:r.y,w:r.w,h:r.h}))]
 const immutablePoints=[...routes.values()].flat().concat(placed.flatMap(r=>[{x:r.x,y:r.y},{x:r.x+r.w,y:r.y+r.h}]))
 const outer=flow?planOuterReturns(n,affected,byId,horizontal,immutablePoints,e=>labelDimensions(n,e)):new Map()
 const swimReturns=new Set(swimlane?affected.filter(e=>isOuterReturn(n,e,byId,horizontal)).map(e=>e.id):[])
 const table=[...n.cells.values()].find(e=>attr(e.object,'fmRole')==='table')
 const swimBounds=swimlane&&table?absoluteRouteBox(n,table):undefined
 for(const edge of edges)if(outer.has(edge.id)){edge.sourceConstraint=side(byId.get(edge.source!)!,true);edge.targetConstraint=side(byId.get(edge.target!)!,false);edge.sourceJetty=24;edge.targetJetty=24}
 const loops=new Map(edges.filter(e=>e.source===e.target).map(e=>[e.id,nativeLoop(byId.get(e.source!)!,solverVertices)])),regular=edges.filter(e=>e.source!==e.target&&!outer.has(e.id))
 let solved:Record<string,RoutePoint[]>={}
 async function solveFixed(obstacles:RouteBox[],items:RouteEdge[]){const {Avoid,core}=await loadSupply(),releases:Array<()=>void>=[],tracked=Object.create(Avoid),result:Record<string,RoutePoint[]>={};tracked.Router=function(...args:any[]){const r=new Avoid.Router(...args),release=r.delete.bind(r);let done=false;r.delete=()=>{if(!done){done=true;release()}};releases.push(()=>r.delete());return r}
 // Fixed midpoint pins fan out into a shared tree stem. The supplied solver
 // rejects duplicate fixed-pin connectors in one transaction, so batch only
 // branches whose fixed pins are globally unique and solve the colliding rest
 // separately. Batching matters: connectors solved in one transaction are
 // nudged into distinct corridors, while separately solved branches know
 // nothing about each other and overlap collinearly in opposite directions.
 try{
  const ordinary=items.filter(edge=>!edge.sourceConstraint),branches=items.filter(edge=>edge.sourceConstraint)
  if(ordinary.length)Object.assign(result,core.computeRoutes(tracked,obstacles,ordinary,{shapeBufferDistance:16,idealNudgingDistance:36}))
  const pinKey=(id:string,pin?:{x:number,y:number,dir:number})=>pin?id+':'+Math.round(pin.x*1e4)+':'+Math.round(pin.y*1e4)+':'+pin.dir:''
  const usage=new Map<string,number>()
  for(const edge of branches)for(const key of[pinKey(edge.source!,edge.sourceConstraint),pinKey(edge.target!,edge.targetConstraint)])usage.set(key,(usage.get(key)??0)+1)
  const unique=new Set(branches.filter(edge=>[pinKey(edge.source!,edge.sourceConstraint),pinKey(edge.target!,edge.targetConstraint)].every(key=>usage.get(key)===1)))
  const batchable=branches.filter(edge=>unique.has(edge)),singles=branches.filter(edge=>!unique.has(edge))
  if(batchable.length)Object.assign(result,core.computeRoutes(tracked,obstacles,batchable,{shapeBufferDistance:16,idealNudgingDistance:36}))
  for(const edge of singles)Object.assign(result,core.computeRoutes(tracked,obstacles,[edge],{shapeBufferDistance:16,idealNudgingDistance:36}))
  return result
 }catch{fail('ROUTING_FAILED','固定libavoid求解失败，未退回可能穿框的路由')}finally{for(const release of releases)release()}}
 if(regular.length)solved=await solveFixed(solverVertices,regular)
 for(const edge of regular){
  try{installRoute(edge,solved[edge.id],solverVertices)}
  catch(error){
   // Category-directed technical pins can contradict the actual placement
   // (e.g. a queue grouped inside the storage band instead of the top strip).
   // The solver then answers a degenerate straight line. Retry this edge once
   // with positional pins derived from the real displacement; the solver still
   // owns every bend and the same orthogonal/collision validation applies.
   if(kind!=='technical'||!edge.sourceConstraint||!(error instanceof Error)||!/^ROUTING_(FAILED|COLLISION):/.test(error.message))throw error
   const s=byId.get(edge.source!)!,t=byId.get(edge.target!)!,dx=t.x+t.w/2-(s.x+s.w/2),dy=t.y+t.h/2-(s.y+s.h/2)
   const pinAt=(b:RouteBox,x:number,y:number)=>({x:x===0||x===1?x:(Math.round(b.x+x*b.w)-b.x)/b.w,y:y===0||y===1?y:(Math.round(b.y+y*b.h)-b.y)/b.h,dir:x===0?4:x===1?8:y===0?1:2})
   const sideways=Math.abs(dx)>=Math.abs(dy)
   const outX=sideways?(dx>=0?1:0):.5,outY=sideways?0.5:(dy>=0?1:0),inX=sideways?(dx>=0?0:1):.5,inY=sideways?0.5:(dy>=0?0:1)
   const fallback={...edge,sourceConstraint:pinAt(s,outX,outY),targetConstraint:pinAt(t,inX,inY),sourceJetty:24,targetJetty:24}
   const retry=await solveFixed(solverVertices,[fallback])
   solved[edge.id]=retry[edge.id]
   installRoute(fallback,solved[edge.id],solverVertices)
   edge.sourceConstraint=fallback.sourceConstraint;edge.targetConstraint=fallback.targetConstraint
  }
 }
 // Freshly solved technical edges can still share a corridor collinearly with
 // immutable existing routes in the opposite direction: those segments are not
 // solver obstacles. Retry each offender with the observed shared portions
 // blocked, shifting both pins along their sides so parallel tracks separate.
 // Bounded like the swimlane refinement; the final gate still decides.
 // The same collinear concealment appears in dataflow feedback channels and
 // architecture band crossings, whose edges are pinned positionally or float
 // freely. Unpinned offenders first receive the positional facing pins the
 // technical contradiction fallback derives; nothing is written back unless a
 // strictly better route is found.
 if(['technical','architecture','dataflow'].includes(kind??''))for(const edge of regular){
  if(loops.has(edge.id)||outer.has(edge.id)||!routes.get(edge.id))continue
  if(!oppositeBlocks(routes,edge.id).length)continue
  const s=byId.get(edge.source!)!,t=byId.get(edge.target!)!
  let pinSource=edge.sourceConstraint,pinTarget=edge.targetConstraint
  if(!pinSource||!pinTarget){
   const displacementX=t.x+t.w/2-(s.x+s.w/2),displacementY=t.y+t.h/2-(s.y+s.h/2),sideways=Math.abs(displacementX)>=Math.abs(displacementY)
   const pinAt=(b:RouteBox,x:number,y:number)=>({x:x===0||x===1?x:(Math.round(b.x+x*b.w)-b.x)/b.w,y:y===0||y===1?y:(Math.round(b.y+y*b.h)-b.y)/b.h,dir:x===0?4:x===1?8:y===0?1:2})
   const outX=sideways?(displacementX>=0?1:0):.5,outY=sideways?0.5:(displacementY>=0?1:0),inX=sideways?(displacementX>=0?0:1):.5,inY=sideways?0.5:(displacementY>=0?0:1)
   pinSource=pinAt(s,outX,outY);pinTarget=pinAt(t,inX,inY)
  }
  const shift=(box:RouteBox,pin:{x:number,y:number,dir:number},fraction:number)=>pin.dir<=2?{x:(Math.round(box.x+box.w*fraction)-box.x)/box.w,y:pin.y,dir:pin.dir}:{x:pin.x,y:(Math.round(box.y+box.h*fraction)-box.y)/box.h,dir:pin.dir}
  let bestLen=routeScore(routes.get(edge.id)!,routes,edge.id).overlapLength,bestBends=solved[edge.id],bestPoints=routes.get(edge.id)!
  for(const fraction of [.38,.62,.26,.74]){
   if(!bestLen)break
   const candidate={...edge,sourceConstraint:shift(s,pinSource,fraction),targetConstraint:shift(t,pinTarget,fraction),sourceJetty:24,targetJetty:24}
   try{
    const obstacles=[...solverVertices,...oppositeBlocks(routes,edge.id)]
    const bends=(await solveFixed(obstacles,[candidate]))[edge.id]
    installRoute(candidate,bends,solverVertices)
    const points=routes.get(edge.id)!,length=routeScore(points,routes,edge.id).overlapLength
    if(length<bestLen){bestLen=length;bestBends=bends;bestPoints=points;edge.sourceConstraint=candidate.sourceConstraint;edge.targetConstraint=candidate.targetConstraint}
   }catch(error){if(!(error instanceof Error)||!/^ROUTING_(FAILED|COLLISION):/.test(error.message))throw error}
  }
  routes.set(edge.id,bestPoints);solved[edge.id]=bestBends
 }
 const sidePin=(box:RouteBox,dir:number,fraction=.5)=>dir<=2
   ?{x:(Math.round(box.x+box.w*fraction)-box.x)/box.w,y:dir===2?1:0,dir}
   :{x:dir===8?1:0,y:(Math.round(box.y+box.h*fraction)-box.y)/box.h,dir}
 const fullSwimlane=swimlane&&!immutablePoints.length
 // On insertion the saved return paths are immutable. Check both directions:
 // a new forward segment can hide a dashed return even when the arrows agree.
 const savedReturns=new Map<string,RoutePoint[]>()
 if(flow)for(const [id,points] of routes){
  const entry=n.cells.get(id)
  if(!affectedIds.has(id)&&entry&&isOuterReturn(n,entry,byId,horizontal))savedReturns.set(id,points)
 }
 if(swimlane||savedReturns.size){
  const handoffs=new Set<string>()
  if(fullSwimlane)for(const edge of regular){
   const s=byId.get(edge.source!)!,t=byId.get(edge.target!)!,a=center(s),b=center(t)
   if(swimReturns.has(edge.id)||(horizontal?a.x!==b.x||a.y>=b.y:a.y!==b.y||a.x>=b.x))continue
   if(attr(n.cells.get(s.id)!.object,'fmLaneId')===attr(n.cells.get(t.id)!.object,'fmLaneId'))continue
   const candidate={...edge,sourceConstraint:sidePin(s,horizontal?2:8),targetConstraint:sidePin(t,horizontal?1:4)}
   try{
    const direct=polyline(s,t,[],candidate.sourceConstraint,candidate.targetConstraint)
    if(direct.length!==2||solverVertices.some(r=>r.id!==s.id&&r.id!==t.id&&meetsBox(direct[0],direct[1],r,8)))continue
    const bends=(await solveFixed(solverVertices,[candidate]))[edge.id]
    if(bends.length)continue
    installRoute(candidate,bends,solverVertices);solved[edge.id]=bends;handoffs.add(edge.id)
   }catch(error){if(!(error instanceof Error)||!/^ROUTING_(FAILED|COLLISION):/.test(error.message))throw error}
  }
  const ordered=regular.filter(edge=>!handoffs.has(edge.id)).sort((a,b)=>Number(swimReturns.has(a.id))-Number(swimReturns.has(b.id)))
  let attempts=0
  for(const edge of flow?ordered:[...ordered,...ordered]){
   const original=routes.get(edge.id)!,feedback=swimReturns.has(edge.id)
   if(flow){
    const conflict=routeScore(original,savedReturns,edge.id)
    if(!conflict.shared&&!conflict.overlapLength)continue
   }else if(!fullSwimlane&&!feedback&&!routeScore(original,routes,edge.id,swimBounds).overlapLength)continue
   let best=routeScore(original,routes,edge.id,swimBounds),bestRoute=original,bestBends=solved[edge.id]
   const source=byId.get(edge.source!)!,target=byId.get(edge.target!)!
   const a=center(source),b=center(target),opposite=[0,2,1,0,8,0,0,0,4]
   const x=b.x>=a.x?8:4,y=b.y>=a.y?2:1
   if(!feedback&&!best.crossings&&!best.overlapLength&&!best.shared&&!best.outside&&best.length<=Math.abs(b.x-a.x)+Math.abs(b.y-a.y))continue
   const directions=Math.abs(b.x-a.x)>Math.abs(b.y-a.y)?[x,y,opposite[y],opposite[x]]:[y,x,opposite[x],opposite[y]]
   const blocks=fullSwimlane&&best.crossings?crossingTracks(edge.id,original,routes,[source,target]):[]
   const obstacles=blocks.length?[...solverVertices,...blocks]:solverVertices
   const alternatives=!flow&&(best.overlapLength||best.crossings||best.shared)?[.5,.25,.75]:[.5]
   for(const fraction of alternatives)for(const from of directions)for(const incoming of directions){
    if(attempts>=Math.min(1800,ordered.length*62))break
    attempts++
    const candidate={...edge,sourceConstraint:sidePin(source,from,fraction),targetConstraint:sidePin(target,opposite[incoming],1-fraction),sourceJetty:16,targetJetty:16}
    try{
     const bends=(await solveFixed(obstacles,[candidate]))[edge.id]
     installRoute(candidate,bends,solverVertices)
     const points=routes.get(edge.id)!,score=routeScore(points,routes,edge.id,swimBounds)
     if(flow){
      const conflict=routeScore(points,savedReturns,edge.id)
      if(conflict.shared||conflict.overlapLength||score.overlapLength>best.overlapLength)continue
     }
     if(score.cost<best.cost){best=score;bestRoute=points;bestBends=bends}
    }catch(error){if(!(error instanceof Error)||!/^ROUTING_(FAILED|COLLISION):/.test(error.message))throw error}
   }
   routes.set(edge.id,bestRoute);solved[edge.id]=bestBends
  }
 }
 // Public libavoid free endpoints form three solver legs through mandatory
 // perimeter gates. No vendor changes, independent grid router or node moves.
 async function solveOuter(edge:RouteEdge,obstacles:RouteBox[]){const plan=outer.get(edge.id)!
  const {sourceGate,targetGate}=plan
  const legs:RouteEdge[]=[{id:edge.id+':out',source:edge.source,sourceConstraint:edge.sourceConstraint,sourceJetty:24,targetPoint:sourceGate},{id:edge.id+':outer',sourcePoint:sourceGate,targetPoint:targetGate},{id:edge.id+':in',sourcePoint:targetGate,target:edge.target,targetConstraint:edge.targetConstraint,targetJetty:24}]
  const bends=await solveFixed(obstacles,legs)
  solved[edge.id]=[...bends[legs[0].id],sourceGate,...bends[legs[1].id],targetGate,...bends[legs[2].id]]
  installRoute(edge,solved[edge.id],obstacles)
 }
 for(const edge of edges)if(outer.has(edge.id)){
  await solveOuter(edge,solverVertices)
  const blockers=oppositeBlocks(routes,edge.id)
  // One solver retry against the precisely observed shared portions only.
  if(blockers.length){
   const s=byId.get(edge.source!)!,t=byId.get(edge.target!)!,plan=outer.get(edge.id)!
   edge.sourceConstraint=outerReturnPort(n,s,true,horizontal,true);edge.targetConstraint=outerReturnPort(n,t,false,horizontal,true)
   let from=Math.round(horizontal?s.x+s.w*edge.sourceConstraint.x:s.y+s.h*edge.sourceConstraint.y),to=Math.round(horizontal?t.x+t.w*edge.targetConstraint.x:t.y+t.h*edge.targetConstraint.y)
   if(Math.abs(from-to)<32){from+=24;to-=24}
   if(horizontal){plan.sourceGate.x=from;plan.targetGate.x=to}else{plan.sourceGate.y=from;plan.targetGate.y=to}
   await solveOuter(edge,[...solverVertices,...blockers])
  }
 }
 function installRoute(edge:typeof edges[number],bends:RoutePoint[],obstacles=vertices){if(!Array.isArray(bends)||bends.length>2000||bends.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||Math.abs(p.x)>50000||Math.abs(p.y)>50000))fail('ROUTING_FAILED','固定路由输出无效')
  const points=polyline(byId.get(edge.source!)!,byId.get(edge.target!)!,bends,edge.sourceConstraint,edge.targetConstraint)
  if(swimlane&&points.length>1){
   const z=points.length-1
   points[0]=perimeterPoint(n.cells.get(edge.source!)!,byId.get(edge.source!)!,points[0],points[1])
   points[z]=perimeterPoint(n.cells.get(edge.target!)!,byId.get(edge.target!)!,points[z],points[z-1])
  }
  for(let i=1;i<points.length;i++){if(points[i-1].x!==points[i].x&&points[i-1].y!==points[i].y)fail('ROUTING_FAILED',`路由不是正交段 (${edge.id}: ${JSON.stringify([points[i-1],points[i]])})`);for(const obstacle of obstacles)if(obstacle.id!==edge.source&&obstacle.id!==edge.target&&meetsBox(points[i-1],points[i],obstacle))fail('ROUTING_COLLISION',`连线 ${edge.id} 穿过障碍 ${obstacle.id}，未返回此布局`)}
  routes.set(edge.id,points)
 }
 for(const edge of edges)if(loops.has(edge.id))routes.set(edge.id,loops.get(edge.id)!.points)
 assertOuterSeparation(routes,new Set(outer.keys()))
 for(const entry of affected){
  let slot:LabelRect|undefined
  const label=readControlledEdge(n,entry)??attr(entry.object,'label')??attr(entry.cell,'value')??''
  if(label){const perimeter=outer.get(entry.id),labelPoints=perimeter?[perimeter.sourceGate,perimeter.targetGate]:routes.get(entry.id)!;let choice=labelSlot(n,entry,labelPoints,vertices,routes,placed)
   if(!choice.rect&&!loops.has(entry.id)&&!outer.has(entry.id)){
    // One bounded retry for this affected edge only, using the fixed solver.
    // Earlier labels/old edges remain immutable; no node or sibling is moved.
    const edge=edges.find(e=>e.id===entry.id)!,obstacles=[...vertices,...placed.map(r=>({id:r.edgeId+':protected-label',x:r.x,y:r.y,w:r.w,h:r.h}))],s=byId.get(edge.source!)!,t=byId.get(edge.target!)!
    // Opposing feedback across one row/column can have only a tiny internal
    // elbow. Give that edge an outward native port pair, then let libavoid
    // find the free external channel; never invent waypoints or move boxes.
    const sameRow=s.y<t.y+t.h&&s.y+s.h>t.y,sameColumn=s.x<t.x+t.w&&s.x+s.w>t.x,outward=(b:RouteBox)=>sameRow?{x:(Math.round(b.x+b.w/2)-b.x)/b.w,y:1,dir:2}:{x:1,y:(Math.round(b.y+b.h/2)-b.y)/b.h,dir:8},rerouted=attr(entry.object,'fmKind')==='feedback'&&(sameRow||sameColumn)?{...edge,sourceConstraint:outward(s),targetConstraint:outward(t),sourceJetty:24,targetJetty:24}:edge
    const retry=await solveFixed(obstacles,[rerouted]);solved[entry.id]=retry[entry.id];installRoute(rerouted,retry[entry.id],obstacles);choice=labelSlot(n,entry,routes.get(entry.id)!,vertices,routes,placed)
    if(!choice.rect&&!immutablePoints.length){
     // Short facing channels inside one row/column often have no perpendicular
     // room for the label at all: another edge's trunk bisects the only gap, or
     // the gap is narrower than the label. Detouring through the free margin
     // above/below (or beside) the neighbours creates a real channel. Try the
     // two axis-perpendicular same-side pin pairs at staggered fractions; the
     // solver still owns every bend, validation is unchanged, and a candidate
     // is only accepted when it carries a legal label slot without reintroducing
     // an opposite-direction overlap. Otherwise the explicit diagnosis stands.
     // This escape is compile-only: with immutable human/manual routes present
     // a blocked corridor is deliberate context, so the bounded rejection is
     // the required answer rather than rerouting around human geometry.
     const a=center(s),b=center(t),sideways=Math.abs(b.x-a.x)>=Math.abs(b.y-a.y),across=sideways?[1,2]:[4,8]
     const beforeBends=solved[entry.id],beforePoints=routes.get(entry.id)!
     let detourCost=Infinity,detourBends=beforeBends,detourPoints=beforePoints,detourSlot:ReturnType<typeof labelSlot>|undefined=undefined
     for(const dir of across)for(const fraction of [.5,.35,.65]){
      const candidate={...edge,sourceConstraint:sidePin(s,dir,fraction),targetConstraint:sidePin(t,dir,fraction),sourceJetty:24,targetJetty:24}
      try{
       const bends=(await solveFixed(obstacles,[candidate]))[edge.id]
       installRoute(candidate,bends,obstacles)
       const points=routes.get(entry.id)!,score=routeScore(points,routes,entry.id)
       if(score.overlapLength||score.cost>=detourCost)continue
       const slot=labelSlot(n,entry,points,vertices,routes,placed)
       if(slot.rect){detourCost=score.cost;detourBends=bends;detourPoints=points;detourSlot=slot}
      }catch(error){if(!(error instanceof Error)||!/^ROUTING_(FAILED|COLLISION):/.test(error.message))throw error}
     }
     // Rejected trials never leak into the saved route: only an accepted detour
     // replaces the earlier retry, otherwise the original diagnosis path is
     // exactly as before.
     solved[entry.id]=detourSlot?detourBends:beforeBends;routes.set(entry.id,detourSlot?detourPoints:beforePoints)
     if(detourSlot)choice=detourSlot
    }
    if(fullSwimlane&&(!choice.rect||routeScore(routes.get(entry.id)!,routes,entry.id,swimBounds).overlapLength)){
     let bestCost=Infinity,bestBends=solved[entry.id],bestPoints=routes.get(entry.id)!,bestSlot=choice
     if(choice.rect)bestCost=routeScore(bestPoints,routes,entry.id,swimBounds).cost
     for(const fraction of [.5,.25,.75])for(const from of [1,2,4,8])for(const to of [1,2,4,8]){
      const candidate={...edge,sourceConstraint:sidePin(s,from,fraction),targetConstraint:sidePin(t,to,1-fraction),sourceJetty:16,targetJetty:16}
      try{
       const bends=(await solveFixed(obstacles,[candidate]))[edge.id]
       installRoute(candidate,bends,obstacles)
       const points=routes.get(entry.id)!,score=routeScore(points,routes,entry.id,swimBounds)
       if(score.outside||score.cost>=bestCost)continue
       const slot=labelSlot(n,entry,points,vertices,routes,placed)
       if(slot.rect){bestCost=score.cost;bestBends=bends;bestPoints=points;bestSlot=slot}
      }catch(error){if(!(error instanceof Error)||!/^ROUTING_(FAILED|COLLISION):/.test(error.message))throw error}
     }
     solved[entry.id]=bestBends;routes.set(entry.id,bestPoints);choice=bestSlot
    }
   }
   if(!choice.rect)fail('ROUTING_LABEL_NO_SPACE',`连线 ${attr(entry.object,'fmId')??entry.id} 的 ${choice.w}×${choice.h}px 标签没有近线空位；请显式自动排版以预留层间或列间标签通道，未改动其他人工对象`)
   slot=choice.rect;placed.push(slot)
  }
  const parentId=attr(entry.cell,'parent'),parent=parentId?n.cells.get(parentId):undefined,parentBox=parent&&children(parent.cell,'mxGeometry').length?absoluteRouteBox(n,parent):{x:0,y:0}
  const oldGeometry=geometry(entry),g=element(n.document,'mxGeometry',{relative:1,as:'geometry'}),bends=solved[entry.id]??[];if(bends.length){const array=element(n.document,'Array',{as:'points'});for(const p of bends)array.appendChild(element(n.document,'mxPoint',{x:p.x-parentBox.x,y:p.y-parentBox.y}));g.appendChild(array)}
  if(slot){const base=midpoint(routes.get(entry.id)!);g.insertBefore(element(n.document,'mxPoint',{x:Math.round(slot.x+slot.w/2-base.x),y:Math.round(slot.y+slot.h/2-base.y),as:'offset'}),g.firstChild)}
  // The canonical routing core rounds its new interior bends to integer pixels.
  // ELK/user node centres may be fractional: attach to those solver-aligned
  // perimeter coordinates using native constraints, never round existing nodes
  // or weaken the final orthogonal/collision/signature checks.
  const points=routes.get(entry.id)!,source=byId.get(attr(entry.cell,'source')!)!,target=byId.get(attr(entry.cell,'target')!)!,first=points[0],last=points.at(-1)!,ports=loops.has(entry.id)?{}:{exitX:(first.x-source.x)/source.w,exitY:(first.y-source.y)/source.h,exitPerimeter:'0',entryX:(last.x-target.x)/target.w,entryY:(last.y-target.y)/target.h,entryPerimeter:'0'}
  entry.cell.replaceChild(g,oldGeometry);setStyle(entry,{...Object.fromEntries([...obsoletePorts.map(key=>[key,undefined]),['edgeStyle','orthogonalEdgeStyle'],['curved','0'],['bezier','0'],['rounded','0']]),...ports,...loops.get(entry.id)?.style})
 }
}
