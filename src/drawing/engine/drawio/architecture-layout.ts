import type{DiagramContent,DiagramNode,Box}from'../../core/model'
import type{NativeLayoutHints}from'./layout-hints'
import{textUnits}from'./template'
import{TEXT_LINE_RATIO,wrappedLineCount}from'./text-fit'
export interface ArchitecturePart{role:'title'|'body'|'item'|'badge';text:string;index?:number;x:number;y:number;width:number;height:number;font:number}
/** Render-only card composition: each item remains a separate editable native cell.
 * Line heights use the fixed font's real 1.45em metric; a smaller factor clips
 * multi-line text visually even when the machine budget appeared to fit. */
export function architectureMetrics(node:DiagramNode,width:number,font:number,minHeight=0,columns?:number){
 const pad=10,gap=6,cols=columns??(width>=260?2:1),parts:ArchitecturePart[]=[],lines=(t:string,f:number,w:number)=>wrappedLineCount(t,f,w)
 // Badges are real fixed boxes: size them to their text instead of clipping a
 // long status inside the historical 40x20 rectangle. The title yields the
 // badge's actual width plus its gap, never a guessed constant.
 const badgeFont=11,badgeTextWidth=node.badge===undefined?0:Math.ceil(textUnits(node.badge)*badgeFont)
 const badgeWidth=node.badge===undefined?0:Math.max(28,Math.min(Math.max(40,Math.floor((width-pad*2)*.55)),badgeTextWidth+10))
 const badgeLines=node.badge===undefined?0:lines(node.badge,badgeFont,badgeWidth)
 const badgeHeight=node.badge===undefined?0:Math.max(20,Math.ceil(badgeLines*badgeFont*TEXT_LINE_RATIO)+4)
 const titleWidth=width-pad*2-(node.badge?badgeWidth+8:0),titleHeight=Math.ceil(lines(node.label,font,titleWidth)*font*TEXT_LINE_RATIO)+4;
 parts.push({role:'title',text:node.label,x:pad,y:6,width:titleWidth,height:titleHeight,font});let y=Math.max(6+titleHeight,node.badge?8+badgeHeight:0)+6;
 if(node.description!==undefined){const height=Math.ceil(lines(node.description,12,width-20)*12*TEXT_LINE_RATIO)+6;parts.push({role:'body',text:node.description,x:pad,y,width:width-20,height,font:12});y+=height+6;}
 const cellWidth=(width-pad*2-gap*(cols-1))/cols,items=node.items??[];let index=0;while(index<items.length){const full=cols>1&&textUnits(items[index])*12>cellWidth-12,row:{text:string;index:number}[]=[];if(full)row.push({text:items[index],index:index++});else while(index<items.length&&row.length<cols){if(row.length&&textUnits(items[index])*12>cellWidth-12)break;row.push({text:items[index],index:index++});}const partWidth=full?width-pad*2:cellWidth,height=Math.max(22,...row.map(v=>Math.ceil(lines(v.text,12,partWidth-12)*12*TEXT_LINE_RATIO)+5));row.forEach((v,c)=>parts.push({role:'item',text:v.text,index:v.index,x:pad+c*(cellWidth+gap),y,width:partWidth,height,font:12}));y+=height+gap;}
 if(node.badge!==undefined)parts.push({role:'badge',text:node.badge,x:width-pad-badgeWidth,y:8,width:badgeWidth,height:badgeHeight,font:badgeFont});return{height:Math.max(minHeight,y+2),parts};
}
export const architectureTone=(index:number,governance=false)=>governance?{stroke:'#a5b4d0',fill:'#f2f4fb',text:'#465473'}:index%2?{stroke:'#319b78',fill:'#edf8f2',text:'#21634e'}:{stroke:'#3f79b1',fill:'#edf5fd',text:'#254f7c'};
/** Ordered layer profile; never used during ordinary saves/wording patches. */
export function layoutArchitecture(content:DiagramContent,hints:NativeLayoutHints={},horizontal=false,compact=true){
 const regular=content.groups.filter(g=>g.kind!=='governance'),governance=content.groups.filter(g=>g.kind==='governance'),labelWidth=100,pad=14,gapForGroup=(id:string)=>Math.max(14,...content.edges.filter(e=>{const a=content.nodes.find(n=>n.id===e.source),b=content.nodes.find(n=>n.id===e.target);return !!e.label&&a?.groupId===id&&a.groupId===b?.groupId;}).map(e=>Math.ceil(textUnits(e.label??'')*13)+40)),columnsFor=(groupId:string)=>{const members=content.nodes.filter(n=>n.kind!=='note'&&n.groupId===groupId),maxItems=Math.max(0,...members.map(n=>n.items?.length??0));return Math.max(1,Math.min(members.length||1,hints.groupColumns?.[groupId]??(members.length<=6?members.length:maxItems>=5?5:3)));},maxColumns=Math.max(2,...regular.map(group=>columnsFor(group.id))),simple=compact&&!content.edges.length&&content.nodes.filter(n=>n.kind!=='note').length<=6&&!Object.keys(hints).length,defaultWidth=simple?Math.min(1900,labelWidth+2*pad+maxColumns*320+(maxColumns-1)*14):1900,mainWidth=Math.max(defaultWidth,...regular.map(group=>{const cols=columnsFor(group.id),gap=gapForGroup(group.id),widest=Math.max(0,...content.nodes.filter(n=>n.groupId===group.id).map(n=>hints.nodes?.[n.id]?.width??0));return labelWidth+2*pad+cols*widest+(cols-1)*gap;})),placed:{node:DiagramNode;box:Box;parent:string;columns:number;governance:boolean;index:number}[]=[],regions:{id:string;box:Box;governance:boolean;index:number}[]=[];let y=128;
 // Labelled dependencies crossing band boundaries need a real corridor: the
 // historical fixed 18px seam is narrower than one 13px label line plus its
 // clearances, so dense converging diagrams could never place their labels.
 // Each boundary reserves what its actual crossing labels require.
 const bandOf=new Map(content.nodes.map(n=>[n.id,n.groupId])),order=new Map(regular.map((g,i)=>[g.id,i]))
 const boundaryNeed=regular.slice(1).map(()=>0),boundaryWidth=regular.slice(1).map(()=>0),boundaryCount=regular.slice(1).map(()=>0)
 for(const edge of content.edges){
  if(!edge.label?.trim())continue
  const a=order.get(bandOf.get(edge.source)??''),b=order.get(bandOf.get(edge.target)??'')
  if(a===undefined||b===undefined||a===b)continue
  const width=Math.max(24,Math.min(180,Math.ceil(textUnits(edge.label)*13)+8)),lines=wrappedLineCount(edge.label,13,width)
  const need=Math.ceil(lines*13*TEXT_LINE_RATIO)+20,wide=width+24
  for(let boundary=Math.min(a,b)+1;boundary<=Math.max(a,b);boundary++)if(boundary>=1&&boundary<regular.length){boundaryNeed[boundary-1]=Math.max(boundaryNeed[boundary-1],need);boundaryWidth[boundary-1]=Math.max(boundaryWidth[boundary-1],wide);boundaryCount[boundary-1]++}
 }
 // One labeled crossing fits the base corridor; dense converging fans also
 // need vertically separated horizontal tracks beside the label row itself.
 // Reserve a small fixed allowance per additional crossing, capped so a
 // pathological diagram cannot explode the canvas, never per-node moves.
 boundaryNeed.forEach((need,i)=>{if(need>0&&boundaryCount[i]>1)boundaryNeed[i]=Math.min(need+160,need+(boundaryCount[i]-1)*12)})
 boundaryWidth.forEach((wide,i)=>{if(wide>0&&boundaryCount[i]>1)boundaryWidth[i]=Math.min(wide+160,wide+(boundaryCount[i]-1)*12)})
 for(const[index,group]of regular.entries()){const members=content.nodes.filter(n=>n.kind!=='note'&&n.groupId===group.id),cols=columnsFor(group.id),gap=gapForGroup(group.id),width=(mainWidth-labelWidth-pad*2-gap*(cols-1))/cols;let rowY=pad+(hints.architectureTopHeaders?.[group.id]??0);
 for(let start=0;start<members.length;start+=cols){const row=members.slice(start,start+cols),height=Math.max(76,...row.map(n=>architectureMetrics(n,hints.nodes?.[n.id]?.width??width,hints.nodes?.[n.id]?.font??15,hints.nodes?.[n.id]?.height??0).height));row.forEach((node,c)=>{const w=hints.nodes?.[node.id]?.width??width;placed.push({node,parent:group.id,columns:w>=260?2:1,governance:false,index,box:{x:labelWidth+pad+c*(width+gap),y:rowY,width:w,height}})});rowY+=height+gap;}
 const height=Math.max(100,rowY);regions.push({id:group.id,index,governance:false,box:{x:24,y,width:mainWidth,height}});y+=height+Math.max(18,boundaryNeed[index]??0);}
 const fullHeight=Math.max(200,y-128-18);for(const[index,group]of governance.entries()){const x=24+mainWidth+24+index*254,members=content.nodes.filter(n=>n.kind!=='note'&&n.groupId===group.id),width=230,top=70,step=(fullHeight-top-14)/Math.max(1,members.length);regions.push({id:group.id,index,governance:true,box:{x,y:128,width,height:fullHeight}});members.forEach((node,i)=>{const h=architectureMetrics(node,width-24,14,0,1).height;placed.push({node,parent:group.id,columns:1,governance:true,index,box:{x:12,y:top+i*step,width:width-24,height:Math.max(h,step-14)}})});}
 if(horizontal){let x=24;const ordered=regions.filter(r=>!r.governance);for(const[i,r]of ordered.entries()){r.box.x=x;r.box.y=128;x+=r.box.width+Math.max(24,boundaryWidth[i]??0);}for(const r of regions.filter(r=>r.governance)){r.box.x=x;r.box.y=128;x+=r.box.width+24;}}
 return{placed,regions};
}
