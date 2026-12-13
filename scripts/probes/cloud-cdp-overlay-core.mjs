import {createHash} from 'node:crypto'
const expected='5df1c82a92720cc96c689fc4ef7dfcaf5713d4f62b02e5a9ca55033dc3fc7ef9'
const anchor='import { NativeDrawioRenderer } from "../rendering/renderer.js";'
const replacement='const NativeDrawioRenderer = class { constructor() { throw new Error("CDP_PROBE_RENDERER_REQUIRED"); } };'
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
/** One pinned compiled input and exactly one replacement; no product file writes. */
export function cloudCDPOverlay(source){
 if(!Buffer.isBuffer(source)||hash(source)!==expected)throw Error('CDP_PROBE_OVERLAY_SOURCE_MISMATCH')
 const text=source.toString('utf8');if(!Buffer.from(text,'utf8').equals(source))throw Error('CDP_PROBE_OVERLAY_ENCODING')
 const at=text.indexOf(anchor);if(at<0||at!==text.lastIndexOf(anchor))throw Error('CDP_PROBE_OVERLAY_ANCHOR')
 const output=Buffer.from(text.slice(0,at)+replacement+text.slice(at+anchor.length),'utf8')
 return {output,sourceSHA256:expected,overlaySHA256:hash(output)}
}
