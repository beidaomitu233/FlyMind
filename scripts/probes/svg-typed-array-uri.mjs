// Fixed-sample experiment only. The vendor throws on lone UTF-16 surrogates;
// TextEncoder alone would replace them, so validate before encoding.
export function typedSvgDataUri(svg){
 if(typeof svg!=='string')throw new TypeError('prototype accepts strings only')
 if(typeof TextEncoder!=='function'||typeof Uint8Array.prototype.toBase64!=='function')throw Error('TYPED_BASE64_UNAVAILABLE')
 for(let i=0;i<svg.length;i++){
  const value=svg.charCodeAt(i)
  if(value>=0xd800&&value<=0xdbff){const next=svg.charCodeAt(++i);if(!(next>=0xdc00&&next<=0xdfff))throw new URIError('URI malformed')}
  else if(value>=0xdc00&&value<=0xdfff)throw new URIError('URI malformed')
 }
 return 'data:image/svg+xml;base64,'+new TextEncoder().encode(svg).toBase64({alphabet:'base64',omitPadding:false})
}
