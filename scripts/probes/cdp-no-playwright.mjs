// Test-only Node 22 preload. This protects both CJS and ESM module resolution.
import {registerHooks} from 'node:module'
if(typeof registerHooks!=='function')throw Error('CDP_PROBE_MODULE_GUARD_UNAVAILABLE')
globalThis[Symbol.for('flymind.cdpProbe.noPlaywright')]=true
registerHooks({resolve(specifier,context,nextResolve){
 if(specifier==='playwright-core'||specifier.startsWith('playwright-core/')||specifier==='playwright'||specifier.startsWith('playwright/'))throw Error('CDP_PROBE_PLAYWRIGHT_FORBIDDEN')
 const result=nextResolve(specifier,context)
 if(/(?:^|\/)node_modules\/(?:playwright-core|playwright)(?:\/|$)/i.test(result.url))throw Error('CDP_PROBE_PLAYWRIGHT_FORBIDDEN')
 return result
}})
