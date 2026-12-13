// Experimental only: scoped to string input, not connected to draw.io.
// Preserve the vendor's btoa(unescape(encodeURIComponent(svg))) bytes.
export function chunkedSvgDataUri(svg, chunkUnits = 64 * 1024) {
  if (typeof svg !== 'string') throw new TypeError('prototype accepts strings only')
  if (!Number.isSafeInteger(chunkUnits) || chunkUnits < 1) throw new RangeError('invalid chunk size')
  const parts = ['data:image/svg+xml;base64,']
  let remainder = ''
  for (let start = 0; start < svg.length;) {
    let end = Math.min(start + chunkUnits, svg.length)
    if (end < svg.length && svg.charCodeAt(end - 1) >= 0xd800 && svg.charCodeAt(end - 1) <= 0xdbff && svg.charCodeAt(end) >= 0xdc00 && svg.charCodeAt(end) <= 0xdfff) end++
    const bytes = remainder + unescape(encodeURIComponent(svg.slice(start, end)))
    const complete = bytes.length - bytes.length % 3
    if (complete) parts.push(btoa(bytes.slice(0, complete)))
    remainder = bytes.slice(complete)
    start = end
  }
  if (remainder) parts.push(btoa(remainder))
  return parts.join('')
}
