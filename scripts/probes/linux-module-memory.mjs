// Isolated import-cost probe; does not open a browser or workspace.
import {readFile} from 'node:fs/promises'
import {performance} from 'node:perf_hooks'
const allowed=new Map([
 ['renderer','/work/lib/server/rendering/renderer.js'],
 ['drawio','/work/lib/src/drawing/engine/drawio/index.js'],
 ['project','/work/lib/src/drawing/engine/project.js'],
 ['playwright','/work/node_modules/playwright-core/index.mjs'],
 ['native','/work/lib/src/drawing/engine/native-canvas.js'],
])
const names=process.argv.slice(2)
if(process.platform!=='linux'||!names.length||names.some(name=>!allowed.has(name)))throw Error('expected fixed module names')
const started=performance.now()
async function measure(name){const current=Number((await readFile('/sys/fs/cgroup/memory.current','utf8')).trim()),peak=Number((await readFile('/sys/fs/cgroup/memory.peak','utf8')).trim());return {name,rss:process.memoryUsage().rss,current,peak,ms:Math.round(performance.now()-started)}}
const samples=[await measure('start')]
for(const name of names){await import(allowed.get(name));samples.push(await measure(name))}
console.log(JSON.stringify({samples}))
