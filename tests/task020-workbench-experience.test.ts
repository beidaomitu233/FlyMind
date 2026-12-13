import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DialogFocusSession,focusableElements,nextCyclicIndex,isEditableTarget,isInsideDialog,isKeyboardClick,clampedMenuPosition,hasOpenStudioDialog} from '../src/drawing/ui/use-dialog-focus'

/** Minimal DOM harness: only the surface DialogFocusSession actually uses. */
function harness(){
 const listeners:Array<(event:unknown)=>void>=[]
 const doc:any={
  activeElement:null,
  body:null,
  addEventListener(_type:string,fn:(event:unknown)=>void){listeners.push(fn)},
  removeEventListener(_type:string,fn:(event:unknown)=>void){const index=listeners.indexOf(fn);if(index>=0)listeners.splice(index,1)}
 }
 const element=(connected=true):any=>({
  isConnected:connected,
  focusCount:0,
  focus(){this.focusCount++;doc.activeElement=this},
  getClientRects:()=>({length:1}),
  closest:()=>null
 })
 doc.body={focus(){doc.activeElement=doc.body},isConnected:true}
 const dispatch=(init:{key:string;shiftKey?:boolean})=>{
  const event={key:init.key,shiftKey:!!init.shiftKey,prevented:false,stopped:false,preventDefault(){this.prevented=true},stopPropagation(){this.stopped=true}}
  for(const listener of [...listeners])listener(event)
  return event
 }
 return {doc,element,dispatch,listenerCount:()=>listeners.length}
}
function panelOf(items:unknown[]){return {querySelectorAll:()=>items}}
async function flush(){await new Promise(resolve=>setTimeout(resolve,0))}

test('dialog focus session keeps Tab cycling inside the panel in both directions',()=>{
 const {doc,element,dispatch}=harness()
 const items=[element(),element(),element()]
 const session=new DialogFocusSession({doc,panel:()=>panelOf(items)})
 session.begin()
 doc.activeElement=items[0]
 let event=dispatch({key:'Tab'})
 assert.equal(doc.activeElement,items[1]);assert.equal(event.prevented,true)
 event=dispatch({key:'Tab',shiftKey:true})
 assert.equal(doc.activeElement,items[0])
 dispatch({key:'Tab',shiftKey:true})
 assert.equal(doc.activeElement,items[2],'shift+tab on the first item wraps to the last')
 dispatch({key:'Tab'})
 assert.equal(doc.activeElement,items[0],'tab on the last item wraps to the first')
 session.end()
})
test('tab with focus outside the panel enters at the first item and end() detaches the listener',()=>{
 const {doc,element,dispatch,listenerCount}=harness()
 const items=[element(),element()]
 const outside=element()
 const session=new DialogFocusSession({doc,panel:()=>panelOf(items)})
 session.begin()
 doc.activeElement=outside
 dispatch({key:'Tab'})
 assert.equal(doc.activeElement,items[0])
 session.end()
 assert.equal(listenerCount(),0)
 doc.activeElement=outside
 dispatch({key:'Tab'})
 assert.equal(doc.activeElement,outside,'no cycling after the session ended')
})
test('escape reaches onEscape only for the topmost dialog and stacked sessions restore order',()=>{
 const {doc,element,dispatch}=harness()
 const escapes:string[]=[]
 const first=new DialogFocusSession({doc,panel:()=>panelOf([element()]),onEscape:()=>escapes.push('first')})
 const second=new DialogFocusSession({doc,panel:()=>panelOf([element()]),onEscape:()=>escapes.push('second')})
 first.begin();second.begin()
 let event=dispatch({key:'Escape'})
 assert.deepEqual(escapes,['second']);assert.equal(event.prevented,true);assert.equal(event.stopped,true)
 second.end()
 dispatch({key:'Escape'})
 assert.deepEqual(escapes,['second','first'],'after the top dialog closes the underlying one answers again')
 first.end()
})
test('focus returns to the connected invoker on close, unless it is gone or focus moved elsewhere',async()=>{
 const {doc,element}=harness()
 const invoker=element(),inside=element()
 const session=new DialogFocusSession({doc,panel:()=>panelOf([inside])})
 doc.activeElement=invoker
 session.begin()
 doc.activeElement=inside
 doc.activeElement=doc.body// browser resets focus to body when the panel is removed
 session.end()
 await flush()
 assert.equal(doc.activeElement,invoker,'focus restored to the invoking control')
 // disconnected invoker: nothing to restore to
 const gone=element()
 gone.isConnected=false
 const second=new DialogFocusSession({doc,panel:()=>panelOf([inside])})
 doc.activeElement=gone
 second.begin()
 doc.activeElement=doc.body
 second.end()
 await flush()
 assert.equal(gone.focusCount??0,0)
 assert.equal(doc.activeElement,doc.body,'no focus jump when the invoker left the document')
 // user already moved focus somewhere meaningful: never steal it back
 const elsewhere=element(),thirdInvoker=element()
 const third=new DialogFocusSession({doc,panel:()=>panelOf([inside])})
 doc.activeElement=thirdInvoker
 third.begin()
 doc.activeElement=elsewhere
 third.end()
 await flush()
 assert.equal(doc.activeElement,elsewhere,'focus deliberately moved elsewhere is preserved')
})
test('autoFocus moves focus into the dialog on open',async()=>{
 const {doc,element}=harness()
 const items=[element(),element()]
 const session=new DialogFocusSession({doc,panel:()=>panelOf(items)})
 session.begin()
 await flush()
 assert.equal(doc.activeElement,items[0])
 session.end()
})
test('focusableElements skips inert subtrees and hidden nodes',()=>{
 const visible:any={focus(){},getClientRects:()=>({length:1}),closest:()=>null}
 const inert:any={focus(){},getClientRects:()=>({length:1}),closest:(s:string)=>s==='[inert]'?{}:null}
 const hidden:any={focus(){},getClientRects:()=>({length:0}),closest:()=>null}
 assert.deepEqual(focusableElements(panelOf([visible,inert,hidden])),[visible])
})
test('pure shortcut helpers encode the workbench keyboard rules',()=>{
 assert.equal(nextCyclicIndex(3,0,-1),2)
 assert.equal(nextCyclicIndex(3,2,1),0)
 assert.equal(nextCyclicIndex(3,-1,1),0)
 assert.equal(nextCyclicIndex(3,-1,-1),2)
 assert.equal(nextCyclicIndex(0,0,1),-1)
 assert.equal(isKeyboardClick({clientX:0,clientY:0}),true)
 assert.equal(isKeyboardClick({clientX:120,clientY:0}),false)
 assert.deepEqual(clampedMenuPosition(2000,2000,1280,720),{x:1060,y:425})
 assert.deepEqual(clampedMenuPosition(2,2,1280,720),{x:8,y:8})
 const input={isContentEditable:false,closest:(s:string)=>s.includes('input')?{}:null}
 assert.equal(isEditableTarget(input),true)
 assert.equal(isEditableTarget({isContentEditable:true,closest:()=>null}),true)
 assert.equal(isEditableTarget({closest:()=>null}),false)
 assert.equal(isEditableTarget(null),false)
 assert.equal(isInsideDialog({closest:(s:string)=>s.includes('[role=dialog]')?{}:null}),true)
 assert.equal(hasOpenStudioDialog({querySelector:()=>({})}),true)
 assert.equal(hasOpenStudioDialog({querySelector:()=>null}),false)
})

const source=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8')
test('NativeStudio wires modal focus traps and keyboard shortcuts without touching session logic',()=>{
 const vue=source('../src/drawing/ui/NativeStudio.vue')
 for(const dialog of['useDialogFocus(newOpen,createPanel','layoutConfirmation.value),layoutPanel','useDialogFocus(recoveriesOpen,recoveriesPanel','useDialogFocus(mappingOpen,mappingPanel'])
  assert.ok(vue.includes(dialog),dialog+' focus trap missing')
 for(const ref of['ref="createPanel"','ref="layoutPanel"','ref="recoveriesPanel"','ref="mappingPanel"','ref="exportTrigger"','ref="exportMenu"'])assert.ok(vue.includes(ref),ref+' missing')
 assert.ok(vue.includes("key==='n'&&!props.readOnly"),'Ctrl+Alt+N guard missing')
 assert.ok(vue.includes("key==='e')"),'Ctrl+Alt+E handler missing')
 assert.ok(vue.includes("key==='g'&&!props.readOnly"),'Ctrl+G/Ctrl+Shift+G grouping guard missing')
 assert.ok(vue.includes('groupSelection(e.shiftKey)'),'Ctrl+G must call the existing groupSelection')
 assert.ok(vue.includes('hasOpenStudioDialog(document)'),'dialog-open probe missing')
 assert.ok(vue.includes('toggleExportMenu(isKeyboardClick($event))'),'export trigger must focus first item when opened by keyboard')
 assert.ok(vue.includes("key==='s'&&!props.readOnly"),'existing Ctrl+S behavior must be preserved')
 assert.ok(vue.includes("key==='f'&&currentKind.value"),'existing Ctrl+F behavior must be preserved')
})
test('WorkspaceSidebar implements the popup keyboard model, guarded search shortcuts and an accessible resizer',()=>{
 const vue=source('../src/drawing/ui/WorkspaceSidebar.vue')
 assert.ok(vue.includes('role="separator"')&&vue.includes('aria-orientation="vertical"')&&vue.includes('resizeKeydown'),'resizer separator semantics/keyboard missing')
 assert.ok(vue.includes('@keydown="menuKeydown"'),'popup menu keydown handler missing')
 assert.ok(vue.includes('clampedMenuPosition'),'popup positioning must stay clamped')
 assert.ok(vue.includes('getBoundingClientRect()'),'keyboard-opened popup must anchor to the invoker')
 assert.ok(vue.includes('closeMenuRestore'),'escape must restore focus to the menu invoker')
 assert.ok(vue.includes('isEditableTarget(e.target)&&e.target!==searchField.value'),'Ctrl+K must not steal focus while typing outside the search field')
 assert.ok(vue.includes("e.key==='/'"),'slash search shortcut missing')
 assert.ok(vue.includes("e.altKey&&key==='g'"),'Ctrl+Alt+G group creation missing')
 assert.ok(vue.includes('role="list"'),'file rows must be consistent list semantics')
 assert.ok(!vue.includes('role="tree"'),'misleading tree role must be removed')
 assert.ok(vue.includes('useDialogFocus(trashOpen,trashPanel'),'trash dialog focus trap missing')
 assert.ok(vue.indexOf('workspace-trash-dialog')<vue.indexOf('</aside>'),'trash overlay must stay inside the single sidebar root so v-show can hide the sidebar')
 assert.ok(vue.includes('searchTrigger.value.focus()'),'search close must restore focus to the search trigger button')
})
test('import and activity dialogs trap focus and keep the working-state escape guard',()=>{
 const importVue=source('../src/drawing/ui/NativeImportDialog.vue')
 assert.ok(importVue.includes('useDialogFocus(visible,panel'),'import focus trap missing')
 assert.ok(importVue.includes('onEscape:()=>close()'),'import escape must go through close() which refuses while working')
 assert.ok(importVue.includes('function close(){if(working.value)return'),'import close() must keep refusing while working')
 const activity=source('../src/drawing/ui/NativeActivityDialog.vue')
 assert.ok(activity.includes('useDialogFocus(visible,panel'),'activity focus trap missing')
})
test('appearance theme maps --fm-* tokens in both themes and keeps small text contrast',()=>{
 const css=source('../src/drawing/ui/studio-appearance.css')
 const dark=css.split('[data-appearance="dark"]')[1]??''
 for(const token of['--fm-ok-bg','--fm-warn-bg','--fm-error-bg','--fm-neutral-bg','--fm-kind-project-bg','--fm-drop-active'])
  assert.ok(css.includes(token+':'),token+' missing in light theme')
 for(const token of['--fm-ok-bg','--fm-warn-bg','--fm-error-bg','--fm-neutral-bg','--fm-kind-project-bg','--fm-hint'])
  assert.ok(dark.includes(token+':'),token+' missing in dark theme')
 assert.ok(css.includes('--fm-muted:var(--ui-muted)'),'fm tokens must map onto ui tokens')
 const row=source('../src/drawing/ui/WorkspaceFileRow.vue')
 assert.ok(!row.includes('#a1a9b6'),'low-contrast hard-coded time color must be replaced')
 assert.ok(row.includes('var(--ui-muted,#5c6470)'),'small row text must use an adequate-contrast token')
})
