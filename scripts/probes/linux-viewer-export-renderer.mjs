// Fixed-sample experiment only. This module is not wired into the product.
// A driver supplies a controlled viewer session; this lifecycle adapter keeps
// the worker slot until that session and its packaging child have settled.
const MiB = 1024 * 1024
const XML_SHAS = new Set(['c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3','0c25618c6a9494100c838f9ffa13de9ff26c53eef1d65ba89c49161ce4a6ce97'])
const cleanedOpenFailures = new WeakMap()

// Only this internal driver protocol can attest that open's own cleanup
// completed. Error properties or arbitrary rejected opens do not attest it.
export async function rejectAfterProbeOpenCleanup(close, cause) {
 await close()
 const token = new Error('probe open failed after verified cleanup')
 cleanedOpenFailures.set(token, cause)
 throw token
}

function error(code) { return Object.assign(new Error(code), {code}) }
function deferred() {
 let resolve, reject
 const promise = new Promise((yes, no) => { resolve = yes; reject = no })
 return {promise, resolve, reject}
}
function deadline(promise, ms) {
 let timer
 return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(error('VIEWER_CLEANUP_UNCERTAIN')), ms) })]).finally(() => clearTimeout(timer))
}

/**
 * Probe-only lifecycle adapter. `driver` is an internal fixture dependency,
 * not a request parameter. It must identify and clean every owned resource;
 * an ambiguous close rejects quiescence and permanently poisons this adapter.
 */
export function createViewerProbeRenderer({driver, sha256, cleanupMs = 5000}) {
 if (!driver || typeof driver.open !== 'function' || typeof driver.package !== 'function' || typeof sha256 !== 'function') throw error('VIEWER_PROBE_CONFIGURATION')
 if (!Number.isInteger(cleanupMs) || cleanupMs < 1 || cleanupMs > 30000) throw error('VIEWER_PROBE_CONFIGURATION')
 let active, closed = false, poison
 const closeSignal = new AbortController()
 function renderTracked(project, options = {}) {
  const q = deferred(); void q.promise.catch(() => {})
  let result
  try {
   if (poison) throw poison
   if (closed) throw error('RENDERER_CLOSED')
   if (active) throw error('RENDERER_BUSY')
   if (options.background !== undefined && options.background !== 'white' || options.scale !== undefined && options.scale !== 1) throw error('VIEWER_PROBE_UNSUPPORTED')
   if (!Number.isInteger(options.timeoutMs ?? 60000) || (options.timeoutMs ?? 60000) < 1 || (options.timeoutMs ?? 60000) > 60000) throw error('INVALID_TIMEOUT')
   if (options.signal?.aborted) throw error('ABORTED')
   const xml = project?.rendering?.engine?.xml
   if (typeof xml !== 'string' || Buffer.byteLength(xml) > 5 * MiB || !XML_SHAS.has(sha256(xml))) throw error('VIEWER_PROBE_UNSUPPORTED')
   const abort = new AbortController(), done = deferred()
   const job = {abort, done: done.promise}; active = job
   const cancel = () => abort.abort(error('ABORTED'))
   const stop = () => abort.abort(error('RENDERER_CLOSED'))
   options.signal?.addEventListener('abort', cancel, {once: true})
   closeSignal.signal.addEventListener('abort', stop, {once: true})
   if (options.signal?.aborted) cancel()
   if (closed) stop()
   const timer = setTimeout(() => abort.abort(error('RENDER_TIMEOUT')), options.timeoutMs ?? 60000)
   const check = () => { if (abort.signal.aborted) throw abort.signal.reason }
   const interrupted = new Promise((_, reject) => { if (abort.signal.aborted) reject(abort.signal.reason); else abort.signal.addEventListener('abort', () => reject(abort.signal.reason), {once: true}) })
   let session, opening, cleanup, openCleaned = false
   const finishSession = () => cleanup ??= (async () => {
    if (opening && !session) { try { session = await opening } catch (cause) { if (!openCleaned) throw cause } }
    if (session) await session.close()
   })()
   const cancelSession = () => { void finishSession().catch(() => {}) }
   abort.signal.addEventListener('abort', cancelSession, {once: true})
   const work = (async () => {
    check(); opening = Promise.resolve().then(() => driver.open(project, abort.signal, reason => abort.abort(reason))).catch(cause => {
     if (cause && (typeof cause === 'object' || typeof cause === 'function') && cleanedOpenFailures.has(cause)) { openCleaned = true; throw cleanedOpenFailures.get(cause) }
     throw cause
    }); session = await opening; check()
    const capture = await session.capture(project, abort.signal); check()
    // Close the whole browser before starting the original SVG heavy worker.
    await finishSession(); session.assertSafe?.(); check()
    const packaged = await driver.package(capture, project, abort.signal, options.timeoutMs ?? 60000); check()
    return packaged
   })()
   void work.catch(() => {})
   result = Promise.race([work, interrupted])
   void (async () => {
    try {
     await result.catch(() => {})
     // An aborted work item may still be executing; never release the slot
     // merely because the outer race rejected. A timeout poisons the adapter.
     await deadline(Promise.all([work.catch(() => {}), finishSession()]), cleanupMs)
     q.resolve()
    } catch (cause) {
     poison = error('VIEWER_CLEANUP_UNCERTAIN'); poison.cause = cause; q.reject(poison)
    } finally {
     clearTimeout(timer); options.signal?.removeEventListener('abort', cancel); closeSignal.signal.removeEventListener('abort', stop)
     if (!poison && active === job) active = undefined
     done.resolve()
    }
   })()
  } catch (cause) { result = Promise.reject(cause); q.resolve() }
  return {result, quiescence: q.promise}
 }
 return {
  renderTracked,
  render(project, options) { return renderTracked(project, options).result },
  async close() {
   closed = true; closeSignal.abort()
   if (active) await active.done
   if (poison) throw poison
  }
 }
}
