'use strict';
/* Liquid Dark for Windows (v405e): reading an .lrc file exactly like the phone (LiquidNative.java encOf / decodeLrc):
 * the encoding is found from the bytes, in this order: "UTF-8 BOM", "UTF-16" (either byte order mark), "UTF-8" (decodes cleanly), "GBK" (Chinese
 * lyrics saved by older players), else "Latin-1". Song info shows it as "LRC encoding"; the lyrics are decoded with it (so GBK / UTF-16 files read right). */
const fs = require('node:fs');
const MAX = 4000000;   // same as the phone (readHead 4 MB)

function encOf(b) {
  if (b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return 'UTF-8 BOM';
  if (b.length >= 2 && ((b[0] === 0xFF && b[1] === 0xFE) || (b[0] === 0xFE && b[1] === 0xFF))) return 'UTF-16';
  try { new TextDecoder('utf-8', { fatal: true }).decode(b); return 'UTF-8'; } catch { }
  try { new TextDecoder('gbk', { fatal: true }).decode(b); return 'GBK'; } catch { }
  return 'Latin-1';
}
function decode(b, enc) {
  switch (enc) {
    case 'UTF-8 BOM': return new TextDecoder('utf-8').decode(b.subarray(3));
    case 'UTF-16': return new TextDecoder(b[0] === 0xFE ? 'utf-16be' : 'utf-16le').decode(b.subarray(2));
    case 'GBK': try { return new TextDecoder('gbk').decode(b); } catch { return Buffer.from(b).toString('latin1'); }
    case 'UTF-8': return new TextDecoder('utf-8').decode(b);
    default: return Buffer.from(b).toString('latin1');
  }
}
/** { text, encoding } of an .lrc file (its first 4 MB, like the phone) */
function readLrc(file) {
  let b = fs.readFileSync(file); if (b.length > MAX) b = b.subarray(0, MAX);
  const encoding = encOf(b);
  return { text: decode(b, encoding), encoding };
}
const readLrcText = file => { try { return readLrc(file).text; } catch { return ''; } };
module.exports = { encOf, decode, readLrc, readLrcText };
