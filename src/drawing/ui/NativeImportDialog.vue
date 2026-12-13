<script setup lang="ts">
import {computed,nextTick,ref,shallowRef} from 'vue'
import type {NativeClient} from '../services/native-client'
import {NativeApiError,nativeRecordIdentity} from '../services/native-types'
import {identifyImportCandidates,selectImportFiles,scanImportEntries,MAX_IMPORT_BATCH_SOURCES,type ImportCandidate,type ImportDirectoryEntry,type ImportSelection} from '../services/import-files'
import type {ImportBatchItem,ImportBatchPreview,ImportBatchTarget} from '../services/import-batch'
import Icon from './Icon.vue'
import {useDialogFocus} from './use-dialog-focus'
const props=defineProps<{client:NativeClient;groups:Array<{id:string;name:string}>}>()
const emit=defineEmits<{changed:[];open:[id:string];pending:[value:boolean]}>()
type Row=ImportCandidate&{selected:boolean;preview?:ImportBatchPreview;result?:'imported'|'duplicate';error?:string;requestId:string;recordId?:string;unknown?:boolean}
const visible=ref(false),working=ref(false),target=ref(''),newName=ref(''),rows=shallowRef<Row[]>([]),message=ref(''),files=ref<HTMLInputElement>(),directory=ref<HTMLInputElement>(),dragging=ref(false)
let batchId=crypto.randomUUID(),generation=0,frozenTarget:ImportBatchTarget|undefined,dragDepth=0
const frozen=ref(false)
const pasting=ref(false),draft=ref(''),editor=ref<HTMLTextAreaElement>()
const editingPaste=computed(()=>pasting.value&&!rows.value.length)
function resetPaste(){pasting.value=false;draft.value=''}
async function switchSource(paste:boolean){
 if(working.value||frozen.value)return
 startOver()
 pasting.value=paste
 await nextTick()
 if(paste)editor.value?.focus()
 else panel.value?.querySelector<HTMLElement>('.import-dropzone')?.focus()
}
async function previewPaste(){
 if(!editingPaste.value||working.value||frozen.value||!draft.value.trim())return
 const text=draft.value.trimStart()
 const json=text.startsWith('{')||text.startsWith('[')
 const file=new File([draft.value],json?'粘贴的图形.json':'粘贴的大纲.md',{type:json?'application/json':'text/markdown'})
 await load(selectImportFiles([file]))
 const row=rows.value[0]
 if(row?.status==='unsupported'){
  message.value=json&&row.reason?.includes('JSON')?'JSON 格式有误，请检查引号、括号和逗号。':row.reason||'无法识别内容，请检查格式。'
  rows.value=[]
 }
 await nextTick()
 if(message.value)editor.value?.focus()
 else panel.value?.querySelector<HTMLButtonElement>('.import-footer .studio-primary:not(:disabled)')?.focus()
}
const selected=computed(()=>rows.value.filter(r=>r.selected&&!r.result&&r.format&&r.data))
const successful=computed(()=>rows.value.filter(r=>r.result==='imported').length)
const readyCount=computed(()=>rows.value.filter(r=>r.status==='ready'&&r.preview&&!r.error).length)
const failedSources=computed(()=>new Set(rows.value.filter(r=>r.error&&r.status==='ready').map(r=>r.itemId)))
function canReplace(row:Row){
 return row.status==='duplicate'&&row.data&&row.preferredItemId&&failedSources.value.has(row.preferredItemId)
}
async function replaceFailedSource(row:Row){
 if(working.value||frozen.value||!canReplace(row))return
 const prior=rows.value.find(r=>r.itemId===row.preferredItemId)
 if(!prior)return
 for(const copy of rows.value){
  if(copy.preferredItemId===prior.itemId)copy.preferredItemId=row.itemId
 }
 prior.selected=false
 prior.status='duplicate'
 prior.preferredItemId=row.itemId
 prior.reason='已改用其他来源'
 prior.error=undefined
 prior.preview=undefined
 prior.recordId=undefined
 row.status='ready'
 row.selected=true
 row.preferredItemId=undefined
 row.reason=undefined
 working.value=true
 update()
 try{await previews()}finally{working.value=false;update()}
}
const targetValue=():ImportBatchTarget=>target.value==='new'?{newGroupName:newName.value.trim()}:{groupId:target.value||null}
function input(row:Row):ImportBatchItem{
 let title:string|undefined
 if(row.format==='drawio'){const base=row.name.replace(/\.(drawio|xml)$/i,'');title=(row.part?.kind==='page'?base+' · '+(row.part.title||`第${row.part.index+1}页`):base).slice(0,160)}
 return {batchId,itemId:row.itemId,requestId:row.requestId,source:{format:row.format!,data:row.data!,...(title?{title}:{})},target:frozenTarget??targetValue()}
}
function update(){rows.value=[...rows.value];emit('pending',rows.value.some(r=>r.unknown)||working.value)}
function show(group:string|null=null){if(!visible.value&&!rows.value.some(r=>r.unknown)){rows.value=[];message.value='';frozen.value=false;frozenTarget=undefined;batchId=crypto.randomUUID();newName.value='';target.value=group??''}visible.value=true}
function close(){if(working.value)return;resetPaste();visible.value=false;dragDepth=0;dragging.value=false}
// Focus trap (TASK-020): Tab cycles inside the dialog and closing restores the
// invoker. Escape must not close while a batch is working, same as the × button.
const panel=ref<HTMLElement>()
useDialogFocus(visible,panel,{onEscape:()=>close()})
function startOver(){if(working.value||rows.value.some(r=>r.unknown))return;rows.value=[];message.value='';frozen.value=false;frozenTarget=undefined;batchId=crypto.randomUUID();generation++;pasting.value=false}
async function load(selection:ImportSelection[]){
 if(working.value||frozen.value)return
 const token=++generation;working.value=true;message.value='';emit('pending',true)
 try{const candidates=await identifyImportCandidates(selection);if(token!==generation)return;rows.value=candidates.map(r=>({...r,selected:r.status==='ready',requestId:crypto.randomUUID()}));await previews(token)}catch(e){message.value=e instanceof Error?e.message:String(e)}finally{if(token===generation){working.value=false;update()}}
}
async function chosen(event:Event){const el=event.target as HTMLInputElement;try{const value=selectImportFiles(el.files??[]);el.value='';await load(value)}catch(e){el.value='';message.value=e instanceof Error?e.message:String(e)}}
function dragFiles(event:DragEvent){return Array.from(event.dataTransfer?.types??[]).includes('Files')}
function dragenter(event:DragEvent){if(!dragFiles(event)||working.value||frozen.value)return;dragDepth++;dragging.value=true}
function dragover(event:DragEvent){if(dragFiles(event))event.dataTransfer!.dropEffect='copy'}
function dragleave(){if(dragDepth>0)dragDepth--;if(!dragDepth)dragging.value=false}
async function dropped(event:DragEvent,group:string|null){
 dragDepth=0;dragging.value=false
 if(working.value||rows.value.some(r=>r.unknown))return
 // Capture entry handles synchronously while DataTransfer is still readable.
 const entries=Array.from(event.dataTransfer?.items??[]).filter(i=>i.kind==='file').map(i=>i.webkitGetAsEntry()).filter(Boolean) as unknown as ImportDirectoryEntry[]
 const fallback=Array.from(event.dataTransfer?.files??[]);show(group)
 if(!frozen.value)resetPaste()
 try{await load(entries.length?await scanImportEntries(entries):selectImportFiles(fallback))}catch(e){message.value=e instanceof Error?e.message:String(e)}
}
async function previews(token=++generation){
 // A new group without a name is not a valid target yet; wait instead of failing every row.
 if(!frozenTarget&&target.value==='new'&&!newName.value.trim())return
 for(const row of rows.value){
  if(token!==generation)return
  if(!row.selected||row.result||!row.format||!row.data)continue
  row.error=undefined
  try{row.preview=await props.client.previewImportItem(input(row));if(row.preview.duplicate)row.recordId=row.preview.duplicate.id;if(!row.preview.supported&&!row.preview.duplicate)row.error='此文件类型尚未启用'}catch(e){row.error=e instanceof Error?e.message:String(e)}
  update()
 }
 // Only actual server fingerprints may associate XML with JSON. Filename is not identity.
 const ordered=[...rows.value].filter(r=>r.selected&&r.preview?.sourceFingerprint).sort((a,b)=>rank(a)-rank(b))
 const preferred=new Map<string,Row>()
 for(const row of ordered){const f=row.preview!.sourceFingerprint!;if(!f.sourceKey||!f.contentHash)continue;const prior=preferred.get(f.sourceKey)
 if(!prior){preferred.set(f.sourceKey,row);continue}
 const p=prior.preview!.sourceFingerprint!
 if(f.contentHash===p.contentHash&&(!f.complete||!p.complete||f.renderHash===p.renderHash)){row.selected=false;row.status='duplicate';row.preferredItemId=prior.itemId;row.reason='与规范源一致，仅导入一份';row.error=undefined}
 else {row.status='conflict';prior.status='conflict';row.selected=false;prior.selected=false;row.reason=prior.reason='同源图形内容或人工排版不同，请选择一份';row.error=prior.error=undefined}
 }
 update()
}
function rank(row:Row){return row.format==='project'?0:row.format==='drawio'?1:2}
async function changeTarget(){if(frozen.value||!rows.value.length)return;batchId=crypto.randomUUID();for(const row of rows.value){row.requestId=crypto.randomUUID();row.preview=undefined;row.error=undefined}working.value=true;try{await previews()}finally{working.value=false;update()}}
async function choose(row:Row,event:Event){if(frozen.value)return;row.selected=(event.target as HTMLInputElement).checked;if(row.selected&&row.sourceId)for(const other of rows.value)if(other!==row&&other.sourceId===row.sourceId)other.selected=false;working.value=true;try{await previews()}finally{working.value=false;update()}}
async function submit(){
 if(working.value||!selected.value.length||target.value==='new'&&!newName.value.trim())return
 const attempted=[...selected.value]
 working.value=true;emit('pending',true);message.value=''
 if(!frozenTarget)frozenTarget=structuredClone(targetValue());frozen.value=true
 try{
  for(const row of [...selected.value].sort((a,b)=>rank(a)-rank(b))){
   if(row.error&&!row.unknown)continue
   row.error=undefined;row.unknown=true;update()
   try{const result=await props.client.commitImportItem(input(row));row.result=result.status;row.recordId=nativeRecordIdentity(result.record).id;row.unknown=false;emit('changed')}
   catch(e){row.error=e instanceof Error?e.message:String(e);row.unknown=!(e instanceof NativeApiError)||e.uncertain}
   update()
  }
 }finally{working.value=false;update()}
 if(attempted.length===1&&attempted[0].result&&attempted[0].recordId){emit('open',attempted[0].recordId);close()}
}
function formatLabel(row:Row){if(/\.(md|markdown)$/i.test(row.path))return 'md';if(/\.xmind$/i.test(row.path))return 'xmind';if(row.format==='project')return 'project';if(row.format==='content')return 'json';if(row.format==='drawio')return 'drawio';return /\.(png|svg)$/i.test(row.path)?'图片':'文件'}
function chip(row:Row):{text:string;tone:string}{
 if(row.result==='imported')return {text:'已导入',tone:'ok'}
 if(row.result==='duplicate')return {text:'已存在，未重复导入',tone:'muted'}
 if(row.unknown)return {text:'结果待确认，可重试',tone:'warn'}
 if(row.error)return {text:'失败',tone:'error'}
 if(row.status==='duplicate')return {text:'重复来源',tone:'muted'}
 if(row.status==='conflict')return {text:'需选择',tone:'warn'}
 if(row.status==='unsupported')return {text:'不支持',tone:'muted'}
 if(!row.preview)return {text:working.value?'预检中…':target.value==='new'&&!newName.value.trim()?'待填写分组名':'待预检',tone:'muted'}
 if(row.preview.duplicate)return {text:'已存在',tone:'muted'}
 return {text:'可导入',tone:'ok'}
}
function resultText(row:Row){if(row.unknown)return '结果待确认，可重试';if(row.error)return row.error;if(canReplace(row))return '首选文件预检失败，可切换来源后重新预检';if(row.status==='duplicate')return row.reason??'重复来源';if(row.status==='unsupported'||row.status==='conflict')return row.reason;if(row.preview)return `${row.preview.title} · ${row.preview.mode==='canvas-only'?'可编辑画布':'业务图形'}${row.preview.quality?.issues.length?' · '+row.preview.quality.issues.length+' 项内容建议':''}`;return ''}
function partLabel(row:Row){if(!row.part)return '';const base=row.part.kind==='page'?`第 ${row.part.index+1} 页`:`工作表 ${row.part.index+1}`;return row.part.title?base+' · '+row.part.title:base}
/** Conversion losses are per part; server preview diagnostics are authoritative and may repeat across cells. */
function hintLines(row:Row):string[]{
 const messages:string[]=[]
 for(const warning of row.warnings??[])if(!messages.includes(warning))messages.push(warning)
 for(const diagnostic of row.preview?.diagnostics??[]){const text=typeof diagnostic?.message==='string'?diagnostic.message:'';if(text&&!messages.includes(text))messages.push(text)}
 if(messages.length<=4)return messages
 return [...messages.slice(0,3),`其余 ${messages.length-3} 项转换或内容提示不再逐条列出`]
}
defineExpose({show,dropped})
</script>
<template>
<div v-if="visible" class="studio-overlay import-overlay" @click.self="close"><section ref="panel" class="studio-dialog import-dialog" role="dialog" aria-modal="true" aria-label="导入图形">
 <header class="import-header">
  <div><h2>导入图形</h2><p class="import-subtitle">支持 FlyMind 文件、draw.io（多页可逐页选择）、XMind（多工作表可逐张选择）和 Markdown 大纲</p></div>
  <button class="studio-icon" aria-label="关闭导入" :disabled="working" @click="close"><Icon name="close" :size="16"/></button>
 </header>
 <div class="import-toolbar">
  <span class="import-toolbar-label">导入到</span>
  <select v-model="target" aria-label="导入目标" :disabled="working||frozen" @change="changeTarget"><option value="">未分组</option><option v-for="group in groups" :key="group.id" :value="group.id">{{group.name}}</option><option value="new">新建分组…</option></select>
  <input v-if="target==='new'" v-model="newName" aria-label="导入新分组名称" placeholder="分组名称" maxlength="80" :disabled="working||frozen" @change="changeTarget">
 </div>
 <div v-if="pasting&&!frozen" class="import-paste">
  <div class="import-paste-tools">
   <label v-if="editingPaste" for="import-text">Markdown 大纲或 FlyMind JSON</label>
   <button v-else class="import-link" :disabled="working" @click="switchSource(true)">修改内容</button>
   <button class="import-link" :disabled="working" @click="switchSource(false)">返回文件选择</button>
  </div>
  <textarea v-if="editingPaste" id="import-text" ref="editor" v-model="draft" :disabled="working" spellcheck="false" placeholder="# 产品计划&#10;- 用户调研&#10;  - 访谈提纲" @input="message=''"></textarea>
 </div>
 <div v-else class="import-dropzone" :class="{dragging,filled:rows.length>0,disabled:working||frozen}" role="button" tabindex="0" aria-label="拖拽或选择要导入的文件" @click="!working&&!frozen&&files?.click()" @keydown.enter.self.prevent="!working&&!frozen&&files?.click()" @keydown.space.self.prevent="!working&&!frozen&&files?.click()" @dragenter.prevent="dragenter" @dragover.prevent="dragover" @dragleave="dragleave" @drop.prevent="dropped($event,target||null)">
  <Icon name="import" :size="rows.length?18:26"/>
  <template v-if="!rows.length"><p class="import-drop-main">拖拽文件或文件夹到此处</p><div class="import-drop-actions"><button class="studio-secondary" type="button" :disabled="working||frozen" @click.stop="files?.click()">选择文件</button><button class="studio-secondary" type="button" :disabled="working||frozen" @click.stop="directory?.click()">选择文件夹</button><button class="studio-secondary" type="button" :disabled="working||frozen" @click.stop="switchSource(true)">粘贴内容</button></div><p class="import-drop-hint">一次最多 {{MAX_IMPORT_BATCH_SOURCES}} 份不同图形 · 单文件不超过 2.5MB</p></template>
  <template v-else><p class="import-drop-compact"><template v-if="frozen">{{rows.some(r=>r.unknown)?'请先重试结果待确认的项目':'本批已提交'}} <button type="button" class="import-link" :disabled="working||rows.some(r=>r.unknown)" @click.stop="startOver">重新选择</button></template><template v-else>拖拽替换当前选择，或 <button type="button" class="import-link" :disabled="working" @click.stop="files?.click()">选择文件</button> / <button type="button" class="import-link" :disabled="working" @click.stop="directory?.click()">选择文件夹</button></template></p></template>
 </div>
 <input ref="files" type="file" multiple accept=".json,.drawio,.xml,.md,.markdown,.xmind,.svg,.png" hidden @change="chosen"><input ref="directory" type="file" webkitdirectory multiple hidden @change="chosen">
 <ul v-if="rows.length" class="import-list" aria-label="导入文件列表">
  <li v-for="row in rows" :key="row.itemId" class="import-row" :class="{disabled:!row.selected}">
   <label class="import-row-check"><input type="checkbox" :aria-label="'导入 '+row.path" :checked="row.selected" :disabled="working||frozen||row.status==='unsupported'||row.status==='duplicate'" @change="choose(row,$event)"></label>
   <span class="import-format" :data-kind="formatLabel(row)">{{formatLabel(row)}}</span>
   <div class="import-row-main"><button v-if="row.recordId" class="import-row-name link" @click="emit('open',row.recordId);close()">{{row.path}}</button><strong v-else class="import-row-name">{{row.path}}</strong><small v-if="row.part" class="import-part">{{partLabel(row)}}</small><small v-if="resultText(row)" :class="{error:row.error||row.status==='conflict'}">{{resultText(row)}}</small><small v-for="hint in hintLines(row)" :key="hint" class="import-hint">{{hint}}</small></div>
   <button v-if="canReplace(row)" type="button" class="import-link" :disabled="working||frozen" @click="replaceFailedSource(row)">改用此文件</button>
   <span v-else class="import-chip" :data-tone="chip(row).tone">{{chip(row).text}}</span>
  </li>
 </ul>
 <p v-if="rows.some(r=>/\.(xmind|md|markdown)$/i.test(r.path))" class="import-note">XMind 每张工作表导入为独立图形，仅保留主题标题与层级；Markdown 支持标题和缩进列表。转换后保存主题内容，不保留原文件及其他信息，各文件的损失项见条目内提示。</p>
 <div v-if="message" class="import-alert" role="alert"><Icon name="bolt" :size="14"/><span>{{message}}</span></div>
 <footer class="studio-dialog-actions import-footer">
  <span class="import-summary" role="status">{{working?'处理中…':successful?'已导入 '+successful+' 张，共 '+rows.length+' 项':rows.length?'共 '+rows.length+' 项 · 已选择 '+selected.length+' 份 · 可导入 '+readyCount+' 份':''}}</span>
  <button v-if="editingPaste" class="studio-primary" :disabled="working||!draft.trim()" @click="previewPaste">预检内容</button>
  <button v-else class="studio-primary" :disabled="working||!selected.length||selected.every(r=>!!r.error&&!r.unknown)||target==='new'&&!newName.trim()" @click="submit">{{frozen?(selected.length?'重试未完成项':'导入完成'):selected.length?'导入 '+selected.length+' 份':'导入'}}</button>
  <button class="studio-secondary" :disabled="working" @click="close">关闭</button>
 </footer>
</section></div>
</template>
<style scoped>
.import-overlay{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
.import-dialog{box-sizing:border-box;width:min(680px,100%);max-width:94vw;min-width:0;max-height:min(90dvh,100%)}
.import-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:18px}
.import-header h2{font-size:18px;letter-spacing:-.3px;font-weight:600}
.import-subtitle{margin-top:4px;font-size:12px;color:var(--fm-muted,#7e8696)}
.import-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.import-toolbar-label{font-size:12px;color:var(--fm-muted,#7e8696);white-space:nowrap}
.import-toolbar select,.import-toolbar input{border:1px solid var(--fm-border,#dde1eb);border-radius:8px;padding:7px 10px;font-size:12px;background:var(--fm-surface,#fff);color:inherit;max-width:220px}
.import-dropzone{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:132px;padding:18px;border:1.5px dashed var(--fm-border,#d4d9e6);border-radius:12px;background:var(--fm-surface-soft,#fafbfd);color:var(--fm-muted,#98a1b3);cursor:pointer;transition:border-color .15s,background .15s,color .15s}
.import-dropzone:hover{border-color:var(--fm-accent,#b6aef0);color:var(--fm-accent,#8172ef)}
.import-dropzone.filled{min-height:0;padding:10px;cursor:default}
.import-dropzone.disabled{opacity:.6;cursor:default}
.import-dropzone.dragging{border-color:var(--fm-accent,#8172ef);background:var(--fm-drop-active,#f1eefe);color:var(--fm-accent,#8172ef)}
.import-drop-main{font-size:13px;font-weight:550;color:var(--fm-muted,#6b7488)}
.import-dropzone.dragging .import-drop-main{color:var(--fm-accent,#8172ef)}
.import-drop-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
.import-paste-tools{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:13px;margin-bottom:8px}
.import-paste textarea{box-sizing:border-box;display:block;width:100%;height:clamp(110px,26dvh,240px);resize:vertical;border:1px solid var(--ui-border,#dde1eb);border-radius:9px;padding:12px;font:13px/1.6 monospace;color:inherit;background:var(--ui-input,#fff)}
.import-paste textarea:focus-visible{outline:2px solid var(--ui-accent,#6559d5)}
.import-alert{overflow-wrap:anywhere}
.import-footer .import-summary{min-width:0;overflow-wrap:anywhere}
@media(max-height:480px),(max-width:480px){
 .import-overlay{padding:12px}
 .import-dialog{max-height:100%;padding:14px}
 .import-header{margin-bottom:10px}
 .import-subtitle{display:none}
 .import-toolbar select,.import-toolbar input{max-width:100%;min-width:0}
 .import-dialog .import-footer{flex-wrap:wrap}
 .import-footer button{white-space:nowrap}
}
.import-drop-hint{font-size:11px}
.import-drop-compact{font-size:12px;color:var(--fm-muted,#7e8696)}
.import-link{color:var(--fm-accent,#8172ef);font-size:12px;padding:0 2px}
.import-link:hover{text-decoration:underline}
.import-list{list-style:none;margin:10px 0 0;padding:0;max-height:44vh;overflow:auto;border-top:1px solid var(--fm-border,#e5e7ef)}
.import-row{display:flex;align-items:center;gap:10px;padding:9px 2px;border-bottom:1px solid var(--fm-border,#e5e7ef)}
.import-row.disabled .import-row-name,.import-row.disabled .import-format{opacity:.55}
.import-row-check input{width:14px;height:14px;margin:0;accent-color:var(--fm-accent,#8172ef)}
.import-format{flex:none;min-width:44px;padding:2px 7px;border-radius:6px;background:var(--fm-neutral-bg,#eef0f6);color:var(--fm-neutral-text,#68748c);font-size:10px;font-weight:600;text-align:center;letter-spacing:.2px}
.import-format[data-kind="project"]{background:var(--fm-kind-project-bg,#e9e5fb);color:var(--fm-kind-project-text,#5c55c9)}
.import-format[data-kind="drawio"]{background:var(--fm-kind-drawio-bg,#e2f0e9);color:var(--fm-kind-drawio-text,#3b7a5b)}
.import-row-main{min-width:0;flex:1}
.import-row-name{display:block;font-size:13px;font-weight:500;overflow-wrap:anywhere;text-align:left}
.import-row-name.link{color:var(--fm-accent,#8172ef);padding:0}
.import-row-main small{display:block;margin-top:3px;font-size:11px;color:var(--fm-muted,#7e8696);overflow-wrap:anywhere}
.import-row-main small.error{color:var(--fm-error-text,#c05c5c)}
.import-row-main small.import-part{color:var(--fm-accent,#8172ef);font-weight:550}
.import-row-main small.import-hint{color:var(--fm-hint,#a86a13)}
.import-chip{flex:none;font-size:11px;font-weight:550;padding:3px 9px;border-radius:20px;white-space:nowrap}
.import-chip[data-tone="ok"]{background:var(--fm-ok-bg,#e4f3ea);color:var(--fm-ok-text,#2e7d4f)}
.import-chip[data-tone="muted"]{background:var(--fm-neutral-bg,#eef0f4);color:var(--fm-neutral-text,#8891a3)}
.import-chip[data-tone="warn"]{background:var(--fm-warn-bg,#fbf0dd);color:var(--fm-warn-text,#a86a13)}
.import-chip[data-tone="error"]{background:var(--fm-error-bg,#fbe7e7);color:var(--fm-error-text,#b54444)}
.import-alert{display:flex;align-items:flex-start;gap:8px;margin-top:12px;padding:10px 12px;border:1px solid var(--fm-error-border,#f0caca);border-radius:10px;background:var(--fm-error-bg,#fdf0f0);color:var(--fm-error-text,#a84444);font-size:12px;line-height:1.5}
.import-alert svg{flex:none;margin-top:1px}
.import-note{margin:10px 0 0;font-size:11px;line-height:1.5;color:var(--fm-muted,#7e8696)}
.import-footer{display:flex;align-items:center;gap:10px;margin-top:16px}
.import-summary{margin-right:auto;font-size:12px;color:var(--fm-muted,#7e8696)}
</style>
