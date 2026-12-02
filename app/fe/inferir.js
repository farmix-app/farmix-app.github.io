// Interpretación «inteligente» de lo leído en empaques reales: entiende etiquetas abreviadas y símbolos
// (LOT, L, B.No, BATCH, E:, EXP, VENC, V, P:, MFG, FAB, F), fechas en cualquier formato (11/2027, 2027-11, 07.2011,
// NOV 2027, 01-10-17) y vota entre varias lecturas de la misma foto. Si hay fechas sin etiqueta, la más tardía es el
// vencimiento y la más temprana la fabricación. Todo lo deducido (sin etiqueta clara) queda para revisar.
import { monthToNumber, ym } from './extract.js';

const MES = { ENE: 1, JAN: 1, FEB: 2, MAR: 3, ABR: 4, APR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, AUG: 8, SEP: 9, SET: 9, OCT: 10, NOV: 11, DIC: 12, DEC: 12 };
const FECHA = /(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})|(\d{4})[\/\-.](\d{1,2})(?:[\/\-.](\d{1,2}))?|(\d{1,2})[\/\-.](\d{4})|(ENE|JAN|FEB|MAR|ABR|APR|MAY|JUN|JUL|AGO|AUG|SEP|SET|OCT|NOV|DIC|DEC)[A-Z]*\.?[\s\/\-.]*(\d{2,4})/gi;
const ETQ_VENC = /(EXP|E\s*:|VENC|VENCE|VTO|CAD|USE\s*BY|V\s*[:.]?$|^V\b|BEST|F\.?\s?V)/i;
const ETQ_FAB = /(MFG|MFD|MF[GD]?\.?\s*D|P\s*:|FAB|ELAB|PROD|F\.?\s?F|^F\b)/i;
const ETQ_LOTE = /(?:^|[^A-Z])(L[O0]TE?|BATCH|B\.?\s?N[O0]\.?|LT|L(?=\s*[:.]?\s*[A-Z0-9]{4})|B(?=\s*[:.]\s*[A-Z0-9]))\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-\/ ]{2,15})/i;
const dos = n => String(n).padStart(2, '0');
const año = y => { y = +y; return y < 100 ? 2000 + y : y; };
function normal(m) {   // → DD/MM/AAAA o MM/AAAA (o null si no es una fecha válida)
  let d, mo, y;
  if (m[1]) { d = +m[1]; mo = +m[2]; y = año(m[3]); }
  else if (m[4]) { y = +m[4]; mo = +m[5]; d = m[6] ? +m[6] : 0; }
  else if (m[7]) { mo = +m[7]; y = +m[8]; d = 0; }
  else { mo = MES[m[9].slice(0, 3).toUpperCase()]; y = año(m[10]); d = 0; }
  if (!(mo >= 1 && mo <= 12) || !(y >= 2000 && y <= 2099) || d > 31) return null;
  return d ? `${dos(d)}/${dos(mo)}/${y}` : `${dos(mo)}/${y}`;
}
const orden = v => { const p = v.split('/').map(Number); return p.length === 3 ? p[2] * 400 + p[1] * 31 + p[0] : p[1] * 400 + p[0] * 31 + 31; };

// variantes: [[{text}...], ...] varias lecturas de la misma foto. Devuelve {lote, vencimiento, fechaFabricacion}: {value, votos, deducido}
export function inferir(variantes) {
  const votos = { lote: {}, vencimiento: {}, fechaFabricacion: {} }, sueltas = {}, add = (f, v, w = 1) => { if (v) votos[f][v] = (votos[f][v] || 0) + w; };
  for (const lines of variantes) {
    const vistos = new Set();
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].text.replace(/[|«»“”"’'`]/g, ' ').replace(/\s+/g, ' ').trim(), T = t.toUpperCase();
      // fechas del renglón, con la etiqueta que tengan delante
      for (const m of T.matchAll(FECHA)) {
        const v = normal(m); if (!v) continue;
        if (/\d{1,2}:\d{2}/.test(T.slice(m.index + m[0].length, m.index + m[0].length + 2))) continue;   // es una hora
        const antes = T.slice(Math.max(0, m.index - 12), m.index);
        if (ETQ_VENC.test(antes)) add('vencimiento', v, 2); else if (ETQ_FAB.test(antes)) add('fechaFabricacion', v, 2);
        else if (!vistos.has(v)) { sueltas[v] = (sueltas[v] || 0) + 1; vistos.add(v); }
      }
      // lote con etiqueta (en el mismo renglón o, si la etiqueta está sola, en el siguiente)
      const ml = T.match(ETQ_LOTE);
      if (ml) { const val = ml[2].replace(/\s+/g, '').replace(/[\/\-]$/, ''); if (/\d/.test(val) && val.length >= 3 && !FECHA.test(val)) add('lote', val, 2); FECHA.lastIndex = 0; }
      else if (/^(L[O0]TE?|LOT|BATCH|B\.?\s?N[O0]\.?)\s*[:.#]?$/.test(T) && lines[i + 1]) { const val = lines[i + 1].text.toUpperCase().replace(/\s+/g, ''); if (/^[A-Z0-9\-]{4,15}$/.test(val) && /\d/.test(val)) add('lote', val, 2); }
    }
  }
  const mejor = f => { const e = Object.entries(votos[f]).sort((a, b) => b[1] - a[1])[0]; return e ? { value: e[0], votos: e[1], deducido: false } : null; };
  const out = { lote: mejor('lote'), vencimiento: mejor('vencimiento'), fechaFabricacion: mejor('fechaFabricacion') };
  // fechas sin etiqueta: la más tardía es el vencimiento; la más temprana, la fabricación
  const sl = Object.keys(sueltas).filter(v => v !== out.vencimiento?.value && v !== out.fechaFabricacion?.value).sort((a, b) => orden(a) - orden(b));
  if (!out.vencimiento && sl.length) out.vencimiento = { value: sl[sl.length - 1], votos: sueltas[sl[sl.length - 1]], deducido: true };
  if (!out.fechaFabricacion && sl.length >= 2 && sl[0] !== out.vencimiento?.value) out.fechaFabricacion = { value: sl[0], votos: sueltas[sl[0]], deducido: true };
  if (out.vencimiento && out.fechaFabricacion && orden(out.fechaFabricacion.value) > orden(out.vencimiento.value)) { const a = out.vencimiento; out.vencimiento = out.fechaFabricacion; out.fechaFabricacion = a; }
  return out;
}
