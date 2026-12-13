import {palette} from '../../core/model'
import type {RenderingPreferences} from '../types'
import {absoluteRouteBox,nativeReadonlyRoutes} from './routing'
import {appendObject,bindingId,box,isLocked,setBox,setStyle,styleValue} from './state'
import {attr,cellText,children,type NativeDocument} from './xml'

const FLOWCHART_BACKGROUND='#f5f7fc'

export function frameFlowchart(native:NativeDocument,theme:RenderingPreferences['theme']='indigo',growOnly=false){
 const cells=[...native.cells.values()]
 const title=cells.find(e=>attr(e.object,'fmRole')==='title'&&attr(e.object,'fmKind')==='flowchart')
 if(!title)return
 const id=bindingId('flowchart-background',attr(title.object,'fmDocumentId')!)
 const existing=native.cells.get(id)
 if(growOnly&&(!existing||isLocked(native,existing)))return
 const body=cells.filter(e=>e!==title&&e!==existing&&attr(e.cell,'vertex')==='1'&&attr(e.cell,'parent')==='1')
  .map(e=>absoluteRouteBox(native,e))
 for(const route of nativeReadonlyRoutes(native)){
  for(const {x,y} of route.points)body.push({id:route.id,x,y,w:0,h:0})
  if(route.label)body.push({...route.label,id:route.id})
 }
 const heading=box(title),margin=36
 const left=(body.length?Math.min(...body.map(b=>b.x)):heading.x)-margin
 const right=Math.max(left+420,(body.length?Math.max(...body.map(b=>b.x+b.w)):heading.x+heading.width)+margin)
 const y=Math.min(heading.y,...body.map(b=>b.y-heading.height-28))
 const bottom=Math.max(y+heading.height+32,...body.map(b=>b.y+b.h))+margin
 if(growOnly&&existing){
  // Expand the generated frame without replacing the user's title or styling.
  const old=box(existing),x=Math.min(old.x,left),top=Math.min(old.y,y-14)
  const width=Math.max(old.x+old.width,right)-x,height=Math.max(old.y+old.height,bottom)-top
  if(width===old.width&&height===old.height)return
  setBox(existing,{x,y:top,width,height})
  if(!isLocked(native,title)&&heading.x===old.x+14&&heading.y===old.y+14&&heading.width===old.width-28)
   setBox(title,{x:x+14,y:top+14,width:width-28})
  return
 }
 setBox(title,{x:left+14,y,width:right-left-28})
 const colors=palette[theme]
 setStyle(title,{text:undefined,shape:'rectangle',rounded:1,arcSize:12,fillColor:colors.dark,gradientColor:colors.brand,gradientDirection:'east',
  strokeColor:'none',fontColor:'#ffffff',fontStyle:1,align:'left',verticalAlign:'middle',spacingLeft:18})
 for(const entry of cells){
  if(attr(entry.object,'fmRole')!=='edge-label')continue
  if(!cellText(entry).trim())setStyle(entry,{fillColor:'none'})
  else if(styleValue(entry,'fillColor')==='#ffffff')setStyle(entry,{fillColor:FLOWCHART_BACKGROUND})
 }
 const frame={x:left,y:y-14,width:right-left,height:bottom-y+14}
 if(existing)setBox(existing,frame)
 else{
  const background=appendObject(native,id,'',{fmType:'decoration',fmRole:'flowchart-background'},{vertex:1,parent:'1',
   style:`shape=rectangle;rounded=1;absoluteArcSize=1;arcSize=22;fillColor=${FLOWCHART_BACKGROUND};strokeColor=#d6dfef;strokeWidth=1;pointerEvents=0;connectable=0;movable=0;resizable=0;selectable=0;`},frame)
  const first=children(native.root).find(e=>!['0','1'].includes(attr(e,'id')??''))
  if(first&&first!==background.object)native.root.insertBefore(background.object,first)
 }
}
