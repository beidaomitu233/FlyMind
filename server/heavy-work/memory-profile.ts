const MiB=1024*1024

/** Server operator opt-in; unknown values retain the stricter default.
 * compact-1g is the production TASK-014 profile for the 1024 MiB flymind.slice aggregate.
 * compact-1_5g deliberately shares the default budgets — it only enables the compact font supply.
 * compact-1_7g is the historical 1744 MiB profile kept for rollback comparison; it is not the
 * current production target. That profile targets the old slice shared by every service and render
 * descendant. Its browser admission equals the bounded Chromium tree peak (~640 MiB: browser,
 * viz/utility and one renderer, draw.io canvas, compact font set, raster and encode buffers)
 * plus the 128 MiB pressure floor: below it an admitted render would be mathematically doomed
 * to trip the mid-render gate, so it is refused up front as a cheap retryable rejection instead.
 * The 128 MiB floor also stays above the slice MemoryHigh gap (1744−1680=64 MiB) with margin
 * for sampling lag and the abort/close path itself. SVG worker budgets keep the proven default
 * values; the bigger slice does not justify shrinking them. */
export function resolveMemoryProfile(name:string|undefined){
 switch(name){
  case 'compact-1g':return{browserAdmissionBytes:384*MiB,svgAdmissionBytes:384*MiB,svgRssBytes:256*MiB,svgHeapMiB:160,browserPressureBytes:64*MiB}
  case 'compact-1_7g':return{browserAdmissionBytes:768*MiB,svgAdmissionBytes:512*MiB,svgRssBytes:384*MiB,svgHeapMiB:256,browserPressureBytes:128*MiB}
  default:return{browserAdmissionBytes:512*MiB,svgAdmissionBytes:512*MiB,svgRssBytes:384*MiB,svgHeapMiB:256,browserPressureBytes:128*MiB}
 }
}

/** Compact profiles share the fixed-slice font supply; only the process budgets differ. */
export function usesCompactFontSupply(name:string|undefined){
 return name==='compact-1g'||name==='compact-1_5g'||name==='compact-1_7g'
}

/** Consecutive below-floor samples required before a mid-render abort; deep samples
 * below half the floor still abort on first sight. Sampling ticks run every ~100 ms, so a
 * transient dip that recovers within ~300 ms no longer kills work that would have finished. */
export const PRESSURE_CONFIRM_SAMPLES=3

/** Capture once from the service environment, not request parameters. */
export const HEAVY_MEMORY_PROFILE=Object.freeze(resolveMemoryProfile(process.env.FLYMIND_MEMORY_PROFILE))
