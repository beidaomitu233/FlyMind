// Isolated product-small experiment only. Not a general renderer.
import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {open, readFile, readdir} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {performance} from 'node:perf_hooks'
import {rejectAfterProbeOpenCleanup} from './linux-viewer-export-renderer.mjs'

const MiB = 1024 * 1024
const fontText = '内存隔离核验核对中文需求完成通过中文流程核对中文需求完成通过'
const sha = value => createHash('sha256').update(value).digest('hex')
const fail = code => Object.assign(new Error(code), {code})
const csp = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' data: blob:; form-action 'none'; base-uri 'self'"
const html = `<!doctype html><meta charset="utf-8"><div id="graph" style="width:1800px;height:1200px;pointer-events:none"></div><script>window.DRAWIO_BASE_URL='/drawio';window.PROXY_URL='/blocked-proxy';window.STYLE_PATH='/drawio/styles';window.SHAPES_PATH='/drawio/shapes';window.STENCIL_PATH='/drawio/stencils';window.DRAW_MATH_URL='/drawio/math4/es5';window.GRAPH_IMAGE_PATH='/drawio/img';window.mxImageBasePath='/drawio/mxgraph/images';window.mxBasePath='/drawio/mxgraph/';</script><script src="/drawio/js/viewer-static.min.js"></script>`

// Probe internal: injectable scheduling lets the no-browser test prove that a
// cancellation during admission never leaves a newly created interval behind.
export async function startProbePressureMonitor(available, signal, abort, scheduling = {setInterval,clearInterval}) {
 const memory = await available()
 if (signal.aborted) throw signal.reason
 if (memory < 512 * MiB) throw fail('RENDER_MEMORY_LOW')
 let observing = false, inflight, stopped = false
 const timer = scheduling.setInterval(() => {
  if (observing || stopped) return
  observing = true
  inflight = available().then(free => { if (!stopped && free < 128 * MiB) abort(fail('RENDER_MEMORY_PRESSURE')) }).catch(() => { if (!stopped) abort(fail('RENDER_MEMORY_CHECK_FAILED')) }).finally(() => { observing = false })
 }, 100)
 timer?.unref?.()
 return async () => { stopped = true; scheduling.clearInterval(timer); await inflight }
}

export async function buildFixedSubsetCSS(manifest, fontRoot, family) {
 if (!manifest || !Array.isArray(manifest.files) || !manifest.files.length || typeof family !== 'string') throw fail('VIEWER_FONT_INVALID')
 const wanted = [...new Set([...fontText].map(c => c.codePointAt(0)))], matches = new Map(wanted.map(cp => [cp, 0])), selected = []
 for (const item of manifest.files) {
  if (!item || !/^FlyMindCJKWeb-[A-Za-z0-9-]+\.woff2$/.test(item.file) || !Number.isSafeInteger(item.bytes) || item.bytes < 1 || !/^[0-9a-f]{64}$/.test(item.sha256) || typeof item.unicodeRange !== 'string') throw fail('VIEWER_FONT_INVALID')
  let hit = false
  for (const range of item.unicodeRange.split(',')) {
   const m = /^U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?$/.exec(range)
   if (!m) throw fail('VIEWER_FONT_RANGE')
   const a = parseInt(m[1], 16), b = m[2] ? parseInt(m[2], 16) : a
   if (a > b || b > 0x10ffff || a <= 0xdfff && b >= 0xd800) throw fail('VIEWER_FONT_RANGE')
   for (const cp of wanted) if (cp >= a && cp <= b) { matches.set(cp, matches.get(cp) + 1); hit = true }
  }
  if (hit) selected.push(item)
 }
 if (selected.length !== 5 || [...matches.values()].some(n => n !== 1)) throw fail('VIEWER_FONT_COVERAGE')
 const rules = []
 for (const item of selected) {
  if (item.bytes > 256 * 1024) throw fail('VIEWER_FONT_INVALID')
  const fd = await open(join(fontRoot, 'web', item.file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
   const st = await fd.stat(); if (!st.isFile() || st.size !== item.bytes) throw fail('VIEWER_FONT_INVALID')
   const bytes = await fd.readFile(); if (bytes.length !== item.bytes || sha(bytes) !== item.sha256) throw fail('VIEWER_FONT_INVALID')
   rules.push(`@font-face{font-family:"${family}";src:url("data:application/font-woff2;charset=utf-8;base64,${bytes.toString('base64')}") format("woff2");font-style:normal;font-weight:400;font-display:block;unicode-range:${item.unicodeRange};}`)
  } finally { await fd.close() }
 }
 const css = rules.join('\n'); if (Buffer.byteLength(css) > 2 * MiB) throw fail('VIEWER_FONT_INVALID')
 return css
}

/** Uses the supplied precompiled tree only; caller must separately pin its SHA. */
export async function createFixedViewerDriver(compiledRoot, resourcesRoot, {onFontDiagnostics,onMemoryDiagnostics} = {}) {
 if (process.platform !== 'linux' || process.getuid?.() === 0 || process.env.FLYMIND_DIAG_DEDICATED !== '1') throw fail('VIEWER_PROBE_ISOLATION')
 const compiled = resolve(compiledRoot), resources = resolve(resourcesRoot)
 if (process.env.FLYMIND_RESOURCES_DIR !== resources) throw fail('VIEWER_PROBE_ISOLATION')
 const text = async name => (await readFile(name, 'utf8')).trim()
 const memorySnapshot = async phase => {
  if (!onMemoryDiagnostics) return
  const stat=Object.fromEntries((await text('/sys/fs/cgroup/memory.stat')).split('\n').map(line=>line.split(' ')).filter(([key])=>['anon','file','shmem'].includes(key)).map(([key,value])=>[key,Number(value)]))
  onMemoryDiagnostics({phase,current:Number(await text('/sys/fs/cgroup/memory.current')),nodeRSS:process.memoryUsage().rss,...stat})
 }
 const memoryMax = await text('/sys/fs/cgroup/memory.max')
 if (await text('/proc/self/cgroup') !== '0::/' || !/^[1-9]\d*$/.test(memoryMax) || !Number.isSafeInteger(Number(memoryMax)) || Number(memoryMax) > 704 * MiB || await text('/sys/fs/cgroup/memory.swap.max') !== '0' || JSON.stringify(await readdir('/sys/class/net')) !== '["lo"]') throw fail('VIEWER_PROBE_ISOLATION')
 const moduleAt = p => import(pathToFileURL(join(compiled, 'lib', p)).href)
 const [{resolveRuntimeAssets, checkRuntimeAssets, runtimeAssetsRouter}, {availableHeavyMemory}, runtime, {BROWSER_FONT_MANIFEST}, {restoreCapturedViewerModel}, {runHeavyWork}, {exportScale}, {DRAWIO_VERSION}, {svgVisibleCharacters}] = await Promise.all([
  moduleAt('server/rendering/assets.js'), moduleAt('server/heavy-work/resources.js'), moduleAt('src/drawing/engine/runtime-assets.js'), moduleAt('src/drawing/engine/browser-font-manifest.js'), moduleAt('server/rendering/viewer-model-restore.js'), moduleAt('server/heavy-work/runner.js'), moduleAt('server/rendering/budgets.js'), moduleAt('src/drawing/engine/constants.js'), moduleAt('server/rendering/svg-fonts.js')
 ])
 const require = createRequire(join(compiled, 'package.json')), express = require('express'), {chromium} = require('playwright-core'), {DOMParser} = require('@xmldom/xmldom')
 const assets = resolveRuntimeAssets()
 return {
  async open(project, signal, abort) {
   let server, browser, context, stopMonitor, monitorPending, closing, listening, launching, creatingContext
   const started = performance.now()
   const external = [], pageErrors = [], failed = []
   const check = () => { if (signal.aborted) throw signal.reason; if (external.length || pageErrors.length || failed.length) throw fail('VIEWER_RESOURCE_ERROR') }
   const close = () => closing ??= (async () => {
    try {
    try { stopMonitor ??= await monitorPending } catch {}
    await stopMonitor?.()
    let first
    // Retain references to pending creations: cancellation cannot treat a
    // later browser/context as already cleaned up.
    try { await listening } catch {}
    try { browser ??= await launching } catch {}
    try { context ??= await creatingContext } catch {}
    try { await context?.close() } catch (e) { first = e }
    try { await browser?.close() } catch (e) { first ??= e }
    if (server) { server.closeAllConnections(); try { await new Promise((yes, no) => server.close(e => e ? no(e) : yes())) } catch (e) { first ??= e } }
    if (first) throw first
    } finally { signal.removeEventListener('abort',onAbort) }
   })()
   const onAbort = () => { void close().catch(() => {}) }
   signal.addEventListener('abort',onAbort,{once:true})
   if (signal.aborted) onAbort()
   try {
    await memorySnapshot('before-assets');const info = await checkRuntimeAssets(assets); check();await memorySnapshot('after-assets')
    const pageCSS = runtime.runtimeFontCSS([runtime.RUNTIME_FONT_FAMILY]), exportCSS = await buildFixedSubsetCSS(BROWSER_FONT_MANIFEST, assets.fontRoot, runtime.RUNTIME_FONT_FAMILY); check()
    const app = express(); app.get('/viewer-probe', (_req, res) => res.set('Content-Security-Policy', csp).type('html').send(html)); app.use(runtimeAssetsRouter(assets))
    server = createServer(app); listening = new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes) }); await listening; check()
    const origin = `http://127.0.0.1:${server.address().port}`
    await memorySnapshot('before-admission');monitorPending = startProbePressureMonitor(availableHeavyMemory,signal,abort); stopMonitor = await monitorPending; check()
    const browserStart = performance.now(); launching = chromium.launch({executablePath:assets.browserExecutable, headless:true, chromiumSandbox:true, args:['--disable-background-networking','--disable-component-update']}); browser = await launching; check()
    if (browser.version() !== runtime.RUNTIME_BROWSER_VERSION) throw fail('BROWSER_VERSION_MISMATCH')
    const browserStartMs = performance.now() - browserStart
    creatingContext = browser.newContext({viewport:{width:1800,height:1200},serviceWorkers:'block'}); context = await creatingContext; check()
    await context.route('**/*', route => { const url = route.request().url(); if (url.startsWith(origin + '/') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue(); if (external.length < 16) external.push(true); return route.abort() })
    const page = await context.newPage(); page.on('pageerror', () => { if (pageErrors.length < 16) pageErrors.push(true) }); page.on('response', r => { if (r.status() >= 400 && failed.length < 16) failed.push(true) })
    const loadStart = performance.now(); await page.goto(origin + '/viewer-probe?math=0', {waitUntil:'load',timeout:30000}); check()
    await page.evaluate(async ({xml, pageCSS, family, text}) => {
     const original = Editor.prototype.loadFonts, states = new WeakMap()
     if (typeof original !== 'function') throw Error('font API unavailable')
     const state = editor => { let s = states.get(editor); if (!s) { s = {pending:0, active:false, calls:0}; states.set(editor,s) } return s }
     const wrapper = function(then) { const s = state(this); s.pending++; if (s.active) s.calls++; let finished = false; const done = (...args) => { if (!finished) { finished = true; s.pending-- } if (typeof then === 'function') return then.apply(this,args) }; try { return original.call(this,done) } catch (e) { if (!finished) s.pending--; throw e } }
     Editor.prototype.loadFonts = wrapper; window.__probeFontLoadTracker = {state,wrapper}
     Editor.configureFontCss(pageCSS)
     for (const weight of ['normal','bold']) for (const char of new Set(text)) { const spec = `${weight} ${weight === 'bold' ? 25 : 16}px "${family}"`; const faces = await document.fonts.load(spec,char); if (!faces.length || faces.some(face => face.status !== 'loaded') || !document.fonts.check(spec,char)) throw Error('font not ready') }
     await document.fonts.ready
     const doc = mxUtils.parseXml(xml); if (doc.getElementsByTagName('parsererror').length) throw Error('invalid XML')
     const viewer = new GraphViewer(document.getElementById('graph'),doc.documentElement,{'responsive':false,'auto-fit':false,'auto-crop':false,'auto-origin':false,'browser-translate':false,'show-note-icons':false,'show-link-icons':false,'show-tooltip-icons':false,lightbox:false,nav:false,border:8,zoom:1})
     if (!viewer.graph || !viewer.editor) throw Error('viewer unavailable')
     viewer.graph.enableFlowAnimation = false; viewer.graph.setEnabled(false); viewer.graph.setPanning(false); window.__viewerProbe = viewer
    }, {xml:project.rendering.engine.xml, pageCSS, family:runtime.RUNTIME_FONT_FAMILY,text:fontText}); check()
    const loadMs = performance.now() - loadStart
    return {
     close, assertSafe:check,
     async capture(input, captureSignal) {
      if (captureSignal.aborted) throw captureSignal.reason; check()
      const exportStart = performance.now()
      const output = await page.evaluate(async ({exportCSS,pageCSS,family}) => {
       const viewer = window.__viewerProbe, graph = viewer.graph, editor = viewer.editor, tracker = window.__probeFontLoadTracker
       const model = () => new XMLSerializer().serializeToString(new mxCodec().encode(graph.getModel()))
       const before = model(), bounds = graph.getGraphBounds(), svgRoot = graph.getSvg('#ffffff',1,8), svg = mxUtils.getXml(svgRoot)
       const state = tracker.state(editor)
       if (state.pending || Editor.prototype.loadFonts !== tracker.wrapper || Object.values(editor.cachedFonts ?? {}).some(x => typeof x !== 'string') || editor.graph.getCustomFonts().length || editor.fontCss !== pageCSS || Editor.prototype.fontCss !== pageCSS) throw Error('font state unsafe')
       const original = Object.getOwnPropertyDescriptor(editor,'resolvedFontCss'), old = editor.resolvedFontCss
       if (original && (!('value' in original) || !original.writable || !original.configurable) || !original && !Object.isExtensible(editor)) throw Error('font state cannot restore')
       Object.defineProperty(editor,'resolvedFontCss',{value:exportCSS,writable:true,configurable:true,enumerable:original?.enumerable ?? true}); state.active = true; state.calls = 0
       let restored = false
       const restore = () => { if (restored) return; restored = true; state.active = false; if (original) Object.defineProperty(editor,'resolvedFontCss',original); else delete editor.resolvedFontCss }
       try {
        const png = await new Promise((yes,no) => editor.exportToCanvas((canvas,root) => { try { if (editor.resolvedFontCss !== exportCSS || state.pending || state.calls !== 1 || !root || [...root.getElementsByTagName('style')].filter(style => style.textContent === exportCSS).length !== 1) throw Error('font proof failed'); if (canvas.width > 2048 || canvas.height > 2048 || canvas.width * canvas.height > 4 * 1024 * 1024) throw Error('canvas limit'); yes({uri:canvas.toDataURL('image/png'),width:canvas.width,height:canvas.height}) } catch (e) { no(e) } },null,null,'#ffffff',() => no(Error('canvas failed')),true,true,1,false,false,null,null,8))
        restore()
        if (editor.resolvedFontCss !== old || editor.fontCss !== pageCSS || Editor.prototype.fontCss !== pageCSS || Editor.prototype.loadFonts !== tracker.wrapper || editor.graph.getCustomFonts().length || document.fonts.status !== 'loaded' || !document.fonts.check(`16px "${family}"`,'核对中文需求完成通过') || before !== model()) throw Error('viewer state changed')
        return {model:before,svg,svgWidth:svgRoot.getAttribute('width'),svgHeight:svgRoot.getAttribute('height'),bounds:{width:bounds.width,height:bounds.height},png}
       } finally { restore() }
      }, {exportCSS,pageCSS,family:runtime.RUNTIME_FONT_FAMILY}); check()
      if (typeof output.model !== 'string' || Buffer.byteLength(output.model) > 5 * MiB || typeof output.svg !== 'string' || Buffer.byteLength(output.svg) > MiB || !/^data:image\/png;base64,[A-Za-z0-9+/]*={0,2}$/.test(output.png?.uri ?? '') || output.png.uri.length > 160 * 1024) throw fail('VIEWER_OUTPUT_INVALID')
      const png = Buffer.from(output.png.uri.slice('data:image/png;base64,'.length),'base64')
      const dimension = raw => { if (!/^\d+(?:\.\d+)?(?:px)?$/.test(raw ?? '')) throw fail('VIEWER_OUTPUT_INVALID'); return Math.ceil(parseFloat(raw)) }
      if (png.length < 24 || !png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) || png.readUInt32BE(16) !== output.png.width || png.readUInt32BE(20) !== output.png.height || dimension(output.svgWidth) !== output.png.width || dimension(output.svgHeight) !== output.png.height) throw fail('VIEWER_OUTPUT_INVALID')
      const scale = exportScale(output.bounds.width,output.bounds.height,1); if (scale !== 1) throw fail('VIEWER_PROBE_UNSUPPORTED')
      return {png,svg:output.svg,model:output.model,width:output.png.width,height:output.png.height,scale,info,browserStartMs,loadMs,exportStart,started}
     }
    }
   } catch (e) { return rejectAfterProbeOpenCleanup(close, e) }
  },
  async package(capture, project, signal, timeoutMs) {
   const restored = await restoreCapturedViewerModel(project,capture.model)
   if (signal.aborted) throw signal.reason
   if (onFontDiagnostics) onFontDiagnostics(diagnoseFixedSVGFonts(capture.svg,DOMParser,svgVisibleCharacters,BROWSER_FONT_MANIFEST))
   if (signal.aborted) throw signal.reason
   const reply = await runHeavyWork('svg-fonts',{svg:capture.svg,fontFile:resolve(assets.fontRoot,runtime.RUNTIME_FONT_FILE)},{signal,timeoutMs})
   if (signal.aborted) throw signal.reason
   return {png:capture.png,svg:reply.svg,width:capture.width,height:capture.height,scale:capture.scale,nativeXML:restored.xml,runtime:{drawioVersion:DRAWIO_VERSION,browserVersion:runtime.RUNTIME_BROWSER_VERSION,fontFamily:runtime.RUNTIME_FONT_FAMILY,fontSha256:capture.info.fontHash},timings:{totalMs:performance.now()-capture.started,browserStartMs:capture.browserStartMs,loadMs:capture.loadMs,exportMs:performance.now()-capture.exportStart},warnings:['isolated fixed-sample viewer experiment; not editor-equivalent']}
  }
 }
}

// Bounded, counts-only diagnostics for this fixed synthetic SVG. This does not
// choose fonts, change SVG, or replace the production worker's own checks.
export function diagnoseFixedSVGFonts(svg, DOMParser, visibleCharacters, manifest, onElement) {
 if (typeof svg !== 'string' || Buffer.byteLength(svg) > MiB || typeof DOMParser !== 'function' || typeof visibleCharacters !== 'function' || !Array.isArray(manifest?.files)) throw fail('VIEWER_FONT_DIAGNOSTIC_INVALID')
 const points = visibleCharacters(svg), result = {productionReturnedCharacters:points !== undefined, cssBackslash:0, cssContentMatches:0, cssJustifyContentMatches:0, cssTextTransformMatches:0, textTransformAttributes:0, formElements:0, complexTextCharacters:0, uncoveredCharacters:null, nodes:0}
 let invalid = false
 const doc = new DOMParser({errorHandler:{warning:()=>{invalid=true},error:()=>{invalid=true},fatalError:()=>{invalid=true}}}).parseFromString(svg,'application/xml')
 if (invalid || doc.documentElement?.localName !== 'svg') throw fail('VIEWER_FONT_DIAGNOSTIC_INVALID')
 const stack = [doc.documentElement]
 while (stack.length) {
  if (++result.nodes > 100000) throw fail('VIEWER_FONT_DIAGNOSTIC_LIMIT')
  const node = stack.pop()
  if (node.nodeType === 1) {
   const name = node.localName, css = name === 'style' ? node.textContent ?? '' : node.getAttribute('style') ?? ''
   onElement?.(name,css)
   if (/\\/.test(css)) result.cssBackslash++
   for (const match of css.matchAll(/\b(?:content|text-transform)\s*:/gi)) {
    if (/^content/i.test(match[0])) {
     result.cssContentMatches++
     const start=match.index-8
     if (start>=0 && css.slice(start,match.index).toLowerCase()==='justify-' && (start===0 || /[; \t\r\n\f]/.test(css[start-1]))) result.cssJustifyContentMatches++
    } else result.cssTextTransformMatches++
   }
   if (node.hasAttribute('text-transform')) result.textTransformAttributes++
   if (['input','select','textarea'].includes(name)) result.formElements++
   if (['style','metadata','script'].includes(name)) continue
  }
  if (node.nodeType === 3 || node.nodeType === 4) for (const char of node.nodeValue ?? '') {
   const cp = char.codePointAt(0)
   if (/[\p{Mark}\u200d]/u.test(char) || cp >= 0x1100 && cp <= 0x11ff || !/[\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]/u.test(char)) result.complexTextCharacters++
  }
  for (let child=node.lastChild;child;child=child.previousSibling) stack.push(child)
 }
 if (points) {
  let missing = 0, operations = 0
  if (points.size > 1024) throw fail('VIEWER_FONT_DIAGNOSTIC_LIMIT')
  const ranges=[]
  for(const file of manifest.files)for(const range of file.unicodeRange.split(',')){
   if(ranges.length>=100000)throw fail('VIEWER_FONT_DIAGNOSTIC_LIMIT')
   const [a,b]=range.slice(2).split('-').map(value=>parseInt(value,16));ranges.push([a,b??a])
  }
  for (const point of points) {
   let covered=false
   for(const [a,b] of ranges){if(++operations>2000000)throw fail('VIEWER_FONT_DIAGNOSTIC_LIMIT');if(point>=a&&point<=b){covered=true;break}}
   if (!covered) missing++
  }
  result.uncoveredCharacters = missing
 }
 return result
}
