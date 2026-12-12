<script setup lang="ts">
import {computed} from 'vue'
import type {NativeMetadata} from '../services/native-types'
import type {DiagramKind} from '../core/model'
import DiagramPreview from './DiagramPreview.vue'
import Icon from './Icon.vue'
const props=defineProps<{readOnly?:boolean;disabled?:boolean;items:NativeMetadata[];kinds:DiagramKind[];labels:Record<DiagramKind,string>}>()
defineEmits<{create:[kind?:DiagramKind];connect:[];team:[];import:[];open:[file:NativeMetadata];assistant:[]}>()
const recent=computed(()=>props.items.filter(i=>i.format===3&&!i.deletedAt).sort((a,b)=>b.savedAt-a.savedAt).slice(0,6))
const date=new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
</script>
<template>
  <section class="drawing-home" aria-label="开始使用 FlyMind">
    <div class="home-inner">
      <div class="home-heading">
        <h1>开始绘图</h1>
        <span v-if="readOnly">当前空间为只读</span>
        <button v-else class="studio-secondary" :disabled="disabled" @click="$emit('import')"><Icon name="import" :size="16"/>导入文件</button>
      </div>
      <div class="home-actions">
        <button class="home-card start" aria-label="创建第一个图形" :disabled="disabled||readOnly" @click="$emit('create')">
          <Icon name="plus" :size="26"/><strong>新建图形</strong><span>空白画布或示例</span>
          <svg viewBox="0 0 110 105" aria-hidden="true"><path d="M7 54h49V23h40M56 54v28h40"/><rect x="4" y="42" width="35" height="24" rx="6"/><rect v-for="y in [12,71]" :key="y" x="73" :y="y" width="34" height="22" rx="6"/></svg>
        </button>
        <button class="home-card ai" :disabled="disabled||readOnly" @click="$emit('assistant')">
          <Icon name="sparkles" :size="26"/><strong>AI 绘图</strong><span>用一句话描述想法</span>
          <svg viewBox="0 0 110 105" aria-hidden="true"><path d="M58 10Q60 50 99 53Q60 56 58 96Q54 56 17 53Q54 50 58 10ZM22 5v24M10 17h24"/></svg>
        </button>
        <button class="home-card group" :disabled="disabled" aria-label="团队协作" @click="$emit('team')">
          <Icon name="people-team" :size="26"/><strong>团队协作</strong><span>邀请成员一起编辑</span>
          <svg viewBox="0 0 110 105" aria-hidden="true"><circle cx="69" cy="32" r="21"/><circle cx="33" cy="53" r="16"/><path d="M31 99a38 38 0 0 1 76 0M4 99a29 29 0 0 1 40-27"/></svg>
        </button>
      </div>
      <div class="home-heading"><h2>{{readOnly?'当前工作区':'按类型创建'}}</h2><button class="studio-text-btn" aria-label="安装到 Codex / WorkBuddy" :disabled="disabled" @click="$emit('connect')"><Icon name="code" :size="16"/>连接 Agent</button></div>
      <div v-if="!readOnly" class="home-kinds">
        <button v-for="kind in kinds" :key="kind" :disabled="disabled" @click="$emit('create',kind)"><DiagramPreview :kind="kind"/>{{labels[kind]}}</button>
      </div>
      <template v-if="recent.length">
        <div class="home-heading"><h2>最近修改</h2></div>
        <button v-for="item in recent" :key="item.id" class="home-recent" :disabled="disabled" @click="$emit('open',item)">
          <Icon :name="item.kind||'files'" :size="19"/><strong>{{item.title}}</strong><span>{{item.kind?labels[item.kind]:'画布'}}</span><time>{{date.format(item.savedAt)}}</time>
        </button>
      </template>
    </div>
  </section>
</template>
<style scoped>
.drawing-home{position:absolute;inset:0;overflow:auto;container-type:inline-size;background:var(--ui-main);color:var(--ui-text);text-align:left}
.home-inner{max-width:1100px;margin:auto;padding:clamp(26px,5cqw,76px) 5cqw 60px}
.home-heading{display:flex;align-items:center;justify-content:space-between;margin:34px 0 14px;min-height:28px}
.home-heading:first-child{margin:0 0 22px}
h1,h2{margin:0;letter-spacing:-.03em;color:var(--ui-text)}
.drawing-home h1{font-size:26px;padding:0;background:none;font-weight:650}h2{font-size:16px}
.home-actions,.home-kinds{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.home-kinds{grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
.drawing-home .home-card,.drawing-home .home-kinds button{position:relative;display:flex;flex-direction:column;border-radius:15px;transition:transform .18s,box-shadow .18s;overflow:hidden}
.drawing-home .home-card{align-items:flex-start;min-height:146px;padding:22px;background:color-mix(in srgb,var(--tint) 10%,var(--ui-main));color:var(--tint);border:1px solid color-mix(in srgb,var(--tint) 18%,transparent)}
.drawing-home .start{color:white;background:linear-gradient(115deg,#5147ce,#7965ef);border:none}
.ai{--tint:#9560de}.group{--tint:#149980}
.home-card strong{font-size:18px;margin-top:10px;color:var(--ui-text)}
.home-card span{font-size:13px;color:var(--ui-muted)}
.start :is(span,strong){color:inherit}
.home-card svg:last-child{position:absolute;width:38%;right:-4%;bottom:5%;fill:none;stroke:currentColor;stroke-width:3;opacity:.31;transform:rotate(-12deg)}
.drawing-home .home-kinds button{padding:6px 6px 12px;border:1px solid var(--ui-border);gap:12px;font-weight:500}
.drawing-home .home-card:hover:enabled,.home-kinds button:hover:enabled{transform:translateY(-3px);box-shadow:0 10px 20px #30265a16}
.drawing-home .home-recent{display:grid;grid-template-columns:25px 1fr 90px max-content;justify-content:stretch;text-align:left;padding:13px;width:100%;border-top:1px solid var(--ui-border);border-radius:0;color:var(--ui-muted)}
.home-recent svg{color:var(--ui-accent)}
.home-recent strong{font-size:14px;font-weight:500;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;color:var(--ui-text)}
.home-recent:hover{background:var(--ui-hover)}
@container(max-width:830px){.home-kinds{grid-template-columns:repeat(3,1fr)}.home-card svg:last-child{display:none}.drawing-home .home-card{padding:16px}.home-actions{gap:9px}}
@container(max-width:540px){.home-actions{grid-template-columns:1fr}.drawing-home .home-card{display:grid;grid-template-columns:34px 1fr;min-height:74px;gap:2px}.home-card svg:first-child{grid-row:span 2}.home-card strong{margin:0;font-size:16px}.home-card svg:last-child{display:block;width:24%}.home-recent span{display:none}.drawing-home .home-recent{grid-template-columns:20px 1fr auto}.home-kinds{grid-template-columns:repeat(2,1fr)}}
@media(prefers-reduced-motion:reduce){.drawing-home button{transition:none!important;transform:none!important}}
</style>
