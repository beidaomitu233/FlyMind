import type {HostPhase} from '../engine/drawio-host/controller'

/**
 * Friendly, non-technical labels for the document open pipeline.
 * Deliberately avoids engine jargon (Chromium/wasm/drawio/bundle).
 * Index 0 covers everything before the editor iframe boots (session
 * restore, document fetch, candidate mounting); the rest map 1:1 to
 * real host handshake milestones.
 */
export const OPEN_STAGES=['正在打开','图形引擎启动','画板启动','画布装配','图形渲染'] as const

/**
 * Map a real host handshake phase to its visible stage index.
 * Warm/reused engines enter at 'load', so earlier stages simply count
 * as already done. 'closed' is never emitted to slots; it falls back
 * to the first engine stage.
 */
export function hostPhaseStage(phase:HostPhase):number{
  if(phase==='init')return 2
  if(phase==='load')return 3
  if(phase==='ready')return OPEN_STAGES.length-1
  return 1
}
