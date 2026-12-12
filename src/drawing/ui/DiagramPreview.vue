<script setup lang="ts">
import type {DiagramKind} from '../core/model'
defineProps<{kind:DiagramKind}>()
</script>

<template>
  <svg class="diagram-illustration" :class="kind" viewBox="0 0 164 82" aria-hidden="true" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" fill="none" stroke="currentColor">
    <g v-if="kind==='mindmap'">
      <path d="M51 41C70 41 72 17 91 17H129M51 41H111M51 41C70 41 72 65 91 65H118"/>
      <rect x="18" y="30" width="42" height="22" rx="11" fill="currentColor"/>
      <path d="M32 41h14" stroke="white"/>
      <path d="M91 17h46M91 41h29M91 65h39" stroke-width="10"/>
    </g>
    <g v-else-if="kind==='flowchart'">
      <path d="M50 40h18M96 40h25M82 54v12h39M115 36l5 4-5 4"/>
      <rect x="17" y="31" width="33" height="18" rx="9" fill="currentColor"/>
      <path d="M82 25l15 15-15 15-15-15z" fill="var(--ui-main)"/>
      <rect x="122" y="32" width="25" height="16" rx="4"/><rect x="122" y="58" width="25" height="16" rx="4"/>
    </g>
    <g v-else-if="kind==='swimlane'">
      <rect x="21" y="10" width="122" height="63" rx="5" fill="var(--ui-main)"/>
      <path d="M21 25h122M61 10v63M102 10v63" opacity=".6"/>
      <path d="M33 18h15M74 18h15M115 18h15" stroke-width="4"/>
      <path d="M41 38h41v21h40"/>
      <rect v-for="(x,i) in [30,71,111]" :key="x" :x="x" :y="i===2?53:32" width="22" height="12" rx="3" fill="currentColor"/>
    </g>
    <g v-else-if="kind==='architecture'">
      <rect v-for="y in [10,34,58]" :key="y" x="26" :y="y" width="112" height="16" rx="4" fill="currentColor" fill-opacity=".12"/>
      <path d="M47 18h70M47 42h25M92 42h25M47 66h12M76 66h12M105 66h12" stroke-width="6"/>
    </g>
    <g v-else-if="kind==='technical'">
      <rect v-for="x in [14,66,118]" :key="x" :x="x" y="13" width="32" height="56" rx="5" stroke-dasharray="4 3"/>
      <path d="M46 41h20M98 41h20M22 30h16v12H22zM26 47h8M30 42v5M76 30l-5 11 5 11M88 30l5 11-5 11M84 33l-4 15M126 33v16q8 6 16 0V33M126 41q8 6 16 0"/>
      <ellipse cx="134" cy="33" rx="8" ry="3"/>
    </g>
    <g v-else>
      <path d="M33 19v22h25M33 63V41M102 41h27M123 36l6 5-6 5"/>
      <circle cx="33" cy="19" r="10" fill="currentColor"/><circle cx="33" cy="63" r="10" fill="currentColor"/>
      <rect x="58" y="26" width="44" height="30" rx="6"/><path d="M68 36h24M68 46h15"/>
      <circle cx="139" cy="41" r="10"/>
    </g>
  </svg>
</template>

<style scoped>
.diagram-illustration{display:block;width:100%;height:90px;color:var(--ui-accent);border-radius:10px;background:color-mix(in srgb,currentColor 7%,var(--ui-main))}
.mindmap{color:#9962eb}.swimlane{color:#098c80}.technical{color:#3184d6}.architecture{color:#db8140}.dataflow{color:#d16588}
</style>
