// Mirrors the fixed production renderer's font and PNG checks for the isolated
// editor probe. The production module itself imports Playwright and is banned.
const fail=(code,message)=>Object.assign(Error(message),{code})
/** Preserve the save proof for both fixed-subset variants. */
export function fixedEditorProbeMode(chromeValue,subsetValue){
 if(!['0','1'].includes(chromeValue)||!['0','1'].includes(subsetValue))throw fail('ISOLATION_REQUIRED','invalid editor diagnostic mode')
 const chromeZero=chromeValue==='1',subset=subsetValue==='1'
 return {chromeZero,subset,probeSave:chromeZero||subset}
}
/** Append only the vendor chromeless switch; preserve model-dependent math. */
export function fixedEditorProbeURL(original,origin,chromeZero=false){
 if(typeof original!=='string'||typeof origin!=='string'||typeof chromeZero!=='boolean')throw fail('CDP_EDITOR_CONFIG','invalid URL')
 let url;try{url=new URL(original)}catch{throw fail('CDP_EDITOR_CONFIG','invalid URL')}
 if(url.origin!==origin||url.pathname!=='/drawio/v31.5.3-fm1/index.html'||url.hash||url.searchParams.has('chrome'))throw fail('CDP_EDITOR_CONFIG','unexpected editor URL')
 if(!chromeZero)return original
 const before=[...url.searchParams];url.searchParams.append('chrome','0');const after=[...url.searchParams]
 if(after.length!==before.length+1||before.some((entry,index)=>entry[0]!==after[index][0]||entry[1]!==after[index][1]))throw fail('CDP_EDITOR_CONFIG','editor URL changed unexpectedly')
 return url.href
}
export function editorProbeFonts(xml,{parseNative,attr,family,aliases}){
 const native=parseNative(xml),fonts=new Set([family])
 for(const entry of native.cells.values()){
  const style=attr(entry.cell,'style')??'';for(const match of style.matchAll(/(?:^|;)fontFamily=([^;]+)(?:;|$)/g))fonts.add(match[1])
  const label=attr(entry.object,'label')??attr(entry.cell,'value')??''
  if(label&&!/(?:^|;)fontFamily=/.test(style))fonts.add('Helvetica')
  if(/(?:^|;)html=1(?:;|$)/.test(style)&&/<(?:iframe|script|foreignObject)\b|font-family\s*[:=]|<font\b/i.test(label))throw fail('UNSUPPORTED_HTML_RESOURCE','unsupported label resources')
 }
 for(const font of fonts)if(!aliases.includes(font))throw fail('UNSUPPORTED_FONT','font is not supplied')
 return [...fonts]
}
export function editorProbeDecodePNG(reply,maxPNGBytes){
 const data=reply.data;delete reply.data
 if(typeof data!=='string'||!data.startsWith('data:image/png;base64,')||data.length>maxPNGBytes*4/3+100)throw fail('OUTPUT_BUDGET','invalid PNG output')
 const png=Buffer.from(data.slice(data.indexOf(',')+1),'base64')
 if(png.length<24||png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw fail('INVALID_PNG','invalid PNG signature')
 return png
}
