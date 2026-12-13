import {nextTick,onBeforeUnmount,watch,type Ref} from 'vue'

/**
 * Shared modal-dialog focus behavior modeled on FlyMindOnboarding /
 * FlyMindAgentConnect: capture the active element when a dialog opens, keep
 * Tab cycling inside the dialog while it is the topmost open dialog, and
 * restore focus to the invoker on close when that element is still connected.
 *
 * The module keeps a small process-wide stack of open sessions so nested or
 * consecutive dialogs never fight over the same keydown event: only the
 * most recently begun session answers Tab/Escape.
 */

export const FOCUSABLE_SELECTOR='button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])'

type PanelLike={querySelectorAll(selectors:string):ArrayLike<unknown>}
export type FocusDocument=Pick<Document,'activeElement'|'body'|'addEventListener'|'removeEventListener'>
export type Focusable={focus:()=>void}

/** Visible, enabled focusable elements inside a dialog panel, in DOM order. */
export function focusableElements(panel:PanelLike):Focusable[]{
 const nodes=Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR)) as Array<Focusable&{closest?:(selector:string)=>unknown;getClientRects?:()=>{length:number}}>
 return nodes.filter(node=>{
  if(typeof node.closest==='function'&&node.closest('[inert]'))return false
  return typeof node.getClientRects==='function'?node.getClientRects().length>0:true
 })
}

/** Cyclic menu/focus navigation: wraps around both ends, tolerates missing current position. */
export function nextCyclicIndex(length:number,current:number,delta:number):number{
 if(length<=0)return -1
 if(current<0||current>=length)return delta>=0?0:length-1
 return (current+delta%length+length)%length
}

/** True when the event target is a text-entry element where typing keys must not be repurposed. */
export function isEditableTarget(target:unknown):boolean{
 if(!target||typeof(target as {closest?:unknown}).closest!=='function')return false
 const element=target as {closest:(selector:string)=>unknown;isContentEditable?:boolean}
 if(element.isContentEditable)return true
 return !!element.closest('input,textarea,select,[contenteditable]')
}

/** True when focus is inside a dialog surface (native dialog or ARIA dialog). */
export function isInsideDialog(target:unknown):boolean{
 if(!target||typeof(target as {closest?:unknown}).closest!=='function')return false
 return !!(target as {closest:(selector:string)=>unknown}).closest('dialog,[role=dialog]')
}

type DialogProbe=Pick<Document,'querySelector'>|{querySelector:(selector:string)=>unknown}
/** True when any studio modal surface is currently rendered, even if focus sits on the page body. */
export function hasOpenStudioDialog(doc:DialogProbe):boolean{
 return !!doc.querySelector('.studio-overlay,.fm-connect-backdrop,.native-mapping-review')
}

/** Clamp a popup menu position inside the viewport with the historical sidebar margins. */
export function clampedMenuPosition(x:number,y:number,innerWidth:number,innerHeight:number):{x:number;y:number}{
 return {x:Math.max(8,Math.min(x,innerWidth-220)),y:Math.max(8,Math.min(y,innerHeight-295))}
}

/** Keyboard-activated click events carry no pointer coordinates; mouse clicks virtually never land exactly on 0,0. */
export function isKeyboardClick(event:{clientX:number;clientY:number}):boolean{
 return event.clientX===0&&event.clientY===0
}

export interface DialogFocusSessionOptions{
 /** Returns the rendered dialog panel, or undefined while v-if has not rendered it yet. */
 panel:()=>PanelLike|undefined|null
 /** Escape handler. Escape is only delivered while this session is the topmost open dialog. */
 onEscape?:(event:KeyboardEvent)=>void
 /** Pick the element to focus on open; defaults to the first focusable element. */
 initialFocus?:(panel:PanelLike)=>{focus:()=>void}|undefined|null
 /** Document injection for tests; defaults to the global document. */
 doc?:FocusDocument
 /** Auto-focus the initial element when begin() is called. Default true. */
 autoFocus?:boolean
}

const stack:DialogFocusSession[]=[]

export class DialogFocusSession{
 private options:DialogFocusSessionOptions
 private previous:{focus:()=>void;isConnected:boolean}|undefined
 private generation=0
 private listening=false
 private listener=(event:Event)=>this.keydown(event as KeyboardEvent)
 constructor(options:DialogFocusSessionOptions){this.options=options}
 get active(){return this.listening}
 private doc():FocusDocument|undefined{return this.options.doc??(typeof document==='undefined'?undefined:document)}
 /** Topmost-wins: only the most recently begun still-open session answers keys. */
 private topmost(){return stack.length>0&&stack[stack.length-1]===this}
 begin(){
  if(this.listening)return
  const doc=this.doc()
  if(!doc)return
  const active=doc.activeElement
  this.previous=active&&typeof(active as unknown as {focus?:unknown}).focus==='function'?active as unknown as {focus:()=>void;isConnected:boolean}:undefined
  this.generation++
  this.listening=true
  stack.push(this)
  doc.addEventListener('keydown',this.listener,true)
  if(this.options.autoFocus!==false)void nextTick().then(()=>this.focusInitial())
 }
 focusInitial():boolean{
  if(!this.listening)return false
  const panel=this.options.panel()
  if(!panel)return false
  const target=this.options.initialFocus?this.options.initialFocus(panel):focusableElements(panel)[0]
  if(!target)return false
  target.focus()
  return true
 }
 private keydown(event:KeyboardEvent){
  if(!this.listening||!this.topmost())return
  if(event.key==='Escape'&&this.options.onEscape){
   event.preventDefault()
   event.stopPropagation()
   this.options.onEscape(event)
   return
  }
  if(event.key!=='Tab')return
  const panel=this.options.panel()
  if(!panel)return
  const items=focusableElements(panel)
  if(!items.length){event.preventDefault();return}
  const doc=this.doc()
  const active=doc?.activeElement
  const index=items.indexOf(active as unknown as Focusable)
  event.preventDefault()
  event.stopPropagation()
  if(event.shiftKey)items[nextCyclicIndex(items.length,index,-1)]?.focus()
  else items[nextCyclicIndex(items.length,index,1)]?.focus()
 }
 /** Detach and restore focus to the captured invoker when it is still connected and focus was left nowhere. */
 end(){
  if(!this.listening)return
  const doc=this.doc()
  if(doc)doc.removeEventListener('keydown',this.listener,true)
  this.listening=false
  const index=stack.indexOf(this)
  if(index>=0)stack.splice(index,1)
  const previous=this.previous,generation=++this.generation
  this.previous=undefined
  if(!previous)return
  void nextTick().then(()=>{
   if(generation!==this.generation||!previous.isConnected)return
   const current=doc?.activeElement
   // Do not steal focus back when the user or the app has already moved it
   // somewhere meaningful; only recover focus that would otherwise be lost.
   if(current&&current!==doc?.body&&typeof(current as {focus?:unknown}).focus==='function')return
   previous.focus()
  })
 }
}

/**
 * Vue wiring: watches a visibility ref together with the panel ref and drives
 * a DialogFocusSession. The watcher is immediate so a dialog that mounts open
 * is trapped from the start, and unmounting the component always releases.
 */
export function useDialogFocus(visible:Ref<boolean>,panel:Ref<PanelLike|undefined|null>,options:Omit<DialogFocusSessionOptions,'panel'>={}){
 const session=new DialogFocusSession({...options,panel:()=>panel.value})
 watch(visible,open=>{if(open)session.begin();else session.end()},{immediate:true})
 onBeforeUnmount(()=>session.end())
 return session
}
