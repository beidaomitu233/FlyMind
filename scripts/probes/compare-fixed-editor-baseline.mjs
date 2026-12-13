// Offline, read-only comparison of two fixed synthetic PNGs and the fixed
// editor's input/capture XML. This does not launch a browser or container.
import {open} from 'node:fs/promises'
import {constants} from 'node:fs'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {projectDrawio,drawioRenderSignature} from '../../lib/src/drawing/engine/drawio/index.js'

const base=new URL('../../output/u40-memory/',import.meta.url)
const fixed=[
 ['editorInput','cdp-editor-fixed-small-chrome-zero-font-subset-2/input.drawio',2846,'c208e2834b5173c895cdb96ca380695ffd35e616d733eb4b6def70ab44375ae3'],
 ['editorCapture','cdp-editor-fixed-small-chrome-zero-font-subset-2/capture.drawio',3296,'b9b0e52a29c651120a805892e765994b5aff812a6209e771220ccecec55e1f31'],
 ['editorPNG','cdp-editor-fixed-small-chrome-zero-font-subset-2/image.png',24009,'66724684cd8df55e0a4cb3faa229081d8dbd863e38b53e0d9daafb81e832706a'],
 ['viewerPNG','viewer-product-native-subsets-western.png',24009,'66724684cd8df55e0a4cb3faa229081d8dbd863e38b53e0d9daafb81e832706a']
]
const sha=value=>createHash('sha256').update(value).digest('hex'),data={}
if(process.argv.length!==2)throw Error('NO_ARGUMENTS_ALLOWED')
for(const [key,path,bytes,hash] of fixed){const handle=await open(new URL(path,base),constants.O_RDONLY);try{const stat=await handle.stat();if(!stat.isFile()||stat.size!==bytes)throw Error('FIXED_INPUT_MISMATCH');const value=Buffer.alloc(bytes);let position=0;while(position<bytes){const {bytesRead}=await handle.read(value,position,bytes-position,position);if(!bytesRead)throw Error('FIXED_INPUT_MISMATCH');position+=bytesRead}if((await handle.stat()).size!==bytes||sha(value)!==hash)throw Error('FIXED_INPUT_MISMATCH');data[key]=value}finally{await handle.close()}}
const input=data.editorInput.toString('utf8'),capture=data.editorCapture.toString('utf8')
const [inputProjection,captureProjection]=await Promise.all([projectDrawio(input),projectDrawio(capture)])
const inputSignature=drawioRenderSignature(input),captureSignature=drawioRenderSignature(capture)
sharp.cache(false);sharp.concurrency(1)
const decode=async bytes=>{const value=await sharp(bytes,{limitInputPixels:753*359,failOn:'error'}).ensureAlpha().raw().toBuffer({resolveWithObject:true});if(value.info.width!==753||value.info.height!==359||value.info.channels!==4||value.data.length!==753*359*4)throw Error('PNG_DIMENSIONS_INVALID');return value.data}
const editor=await decode(data.editorPNG),viewer=await decode(data.viewerPNG)
let differentPixels=0;for(let i=0;i<editor.length;i+=4)if(editor[i]!==viewer[i]||editor[i+1]!==viewer[i+1]||editor[i+2]!==viewer[i+2]||editor[i+3]!==viewer[i+3])differentPixels++
const result={scope:'fixed synthetic sample; viewer restored XML not available for direct comparison',xml:{inputSHA256:sha(data.editorInput),captureSHA256:sha(data.editorCapture),inputBusinessHash:inputProjection.contentHash,captureBusinessHash:captureProjection.contentHash,businessHashEqual:inputProjection.contentHash===captureProjection.contentHash,inputRenderSignatureSHA256:sha(inputSignature),captureRenderSignatureSHA256:sha(captureSignature),renderSignatureEqual:inputSignature===captureSignature},png:{editorSHA256:sha(data.editorPNG),viewerSHA256:sha(data.viewerPNG),width:753,height:359,channels:4,totalPixels:753*359,differentPixels,sharp:sharp.versions.sharp,vips:sharp.versions.vips}}
console.log(JSON.stringify(result))
if(!result.xml.businessHashEqual||!result.xml.renderSignatureEqual||differentPixels)process.exitCode=1
