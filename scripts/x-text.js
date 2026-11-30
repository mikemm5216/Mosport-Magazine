/* X weighted character count (280). Rules from
 * https://docs.x.com/fundamentals/counting-characters
 * and the official twitter-text v3 weight ranges (default weight 2,
 * listed BMP Latin/punctuation ranges weight 1; URLs 23; emoji clusters 2).
 */
'use strict';

const URL_WEIGHT = 23;
// twitter-text config/v3.json ranges (weight 100 at scale 100 → 1).
const ONE = [
  [0, 4351],
  [8192, 8205],
  [8208, 8223],
  [8242, 8247]
];
const URL_RE = /https?:\/\/[^\s]+/g;

function isUrlCharWeightOne(cp) {
  return ONE.some(([a, b]) => cp >= a && cp <= b);
}

function isEmojiCp(cp) {
  return (cp >= 0x1F000 && cp <= 0x1FAFF) ||
    (cp >= 0x2600 && cp <= 0x27BF) ||
    cp === 0x200D || cp === 0xFE0F ||
    (cp >= 0x1F3FB && cp <= 0x1F3FF) ||
    (cp >= 0x1F1E6 && cp <= 0x1F1FF);
}

function textWeight(s) {
  const cps = [...s].map(ch => ch.codePointAt(0));
  let i = 0, total = 0;
  while (i < cps.length) {
    const start = i;
    if (isEmojiCp(cps[i])) {
      i += 1;
      while (i < cps.length && (isEmojiCp(cps[i]) || cps[i] === 0x20E3)) i += 1;
      total += 2;
    } else {
      total += isUrlCharWeightOne(cps[i]) ? 1 : 2;
      i += 1;
    }
    void start;
  }
  return total;
}

function weightedLength(text) {
  const nfc = String(text).normalize('NFC');
  let total = 0, last = 0;
  URL_RE.lastIndex = 0;
  let m;
  while ((m = URL_RE.exec(nfc))) {
    total += textWeight(nfc.slice(last, m.index));
    total += URL_WEIGHT;
    last = m.index + m[0].length;
  }
  total += textWeight(nfc.slice(last));
  return total;
}

function fitsX(text) {
  return weightedLength(text) <= 280;
}

function fitWeighted(preferred, fallbacks, limit) {
  if (weightedLength(preferred) <= limit) return preferred;
  for (const alt of fallbacks) {
    if (weightedLength(alt) <= limit) return alt;
  }
  return fallbacks[fallbacks.length - 1] || preferred;
}

module.exports = { weightedLength, fitsX, fitWeighted, URL_WEIGHT, textWeight };
