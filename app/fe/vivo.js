// Motor del «Escáner en vivo» de FARMA-ETIQUETA 1.24.1 (js/live.js) sin su pantalla propia, para usarlo dentro del
// escáner de FARMIX: la misma cámara busca el QR de FARMIX y, a la vez, lee el texto y los códigos del empaque.
// Reglas de FARMA-ETIQUETA que se conservan:
//  - un dato es SEGURO cuando se lee igual varias veces (lote y fechas: 3) y al menos el doble que cualquier lectura rival;
//  - un lote sin etiqueta (LOTE, LOT…) no se adivina; las casillas L / F / V se buscan cada 3 imágenes;
//  - el código GS1 (DataMatrix / QR del empaque) trae lote y fechas exactos y cuenta como seguro de inmediato;
//  - un dato sin confirmar solo se acepta si el usuario lo toca.
import { recognize, initOCR, nativeOcrEngine } from './ocr.js';
import { extractFields, extractZone } from './extract.js';
import { readBoxes } from './boxes.js';
import { fixLotLines } from './glyphs.js';
import { readBarcodes, parseGS1 } from './barcode.js';
import { LOW } from './perf.js';
import { leerRelieve } from './relieve2.js';
import { leerRenglones } from './regiones.js';
import { inferir } from './inferir.js';

export const NAMES = { nombre: 'Nombre', concentracion: 'Concentración', formaFarmaceutica: 'Forma', laboratorio: 'Laboratorio',
  registroSanitario: 'Registro INVIMA', lote: 'Lote', fechaFabricacion: 'Fabricación', vencimiento: 'Vencimiento', codigoBarras: 'Código de barras' };
const need = f => ['lote', 'fechaFabricacion', 'vencimiento'].includes(f) ? 3 : 2;

// En la app Android con Google ML Kit no se descarga Tesseract: el teléfono lee el texto.
export const preparar = async prog => { if (await nativeOcrEngine()) return; return initOCR(prog); };
export const motorNativo = nativeOcrEngine;

export function motorVivo() {
  const votes = {}, best = {}, vistos = {}; let n = 0, barDone = false, lectura = 0;   // vistos: en cuántas imágenes distintas apareció cada valor
  const sure = f => !!best[f] && (best[f].forced || (!best[f].relief && best[f].n >= need(f) && best[f].n >= 2 * best[f].rival));
  const vote = (f, v, w = 1) => {   // (v y w pueden cambiar si la lectura completa a otra)
    if (!v || !NAMES[f]) return;
    // leyendas del empaque que no son el nombre del medicamento
    if (f === 'nombre' && /VENTA|RECETA|M[EÉ]DICA|MANT[EÉ]NGASE|ALCANCE|NI[NÑ]OS|COMPOSICI|ALMACEN|TEMPERATURA|EMPAQUE|INDICACI|CONTRAINDIC|ADVERTENC|PRECAUC|DOSIFICACI|V[IÍ]A DE|ELABORADO|DISTRIBUIDO|FABRICADO|IMPORTADO|REGISTRO|INVIMA|LOTE|VENCE|EXCIPIENTE|CADA |USO |LEA |CONSULTE|LINTERNA/i.test(v)) return;
    const k = (votes[f] ||= {});
    // lecturas cortadas por un reflejo o el borde («071070» frente a «0710709»): gana la completa y se queda con los votos
    if (['lote', 'vencimiento', 'fechaFabricacion', 'registroSanitario'].includes(f)) {
      const nv = v.replace(/[\s.\-\/]/g, '');
      for (const o of Object.keys(k)) { const no = o.replace(/[\s.\-\/]/g, ''); if (o === v || no.length < 3) continue;
        if (nv.startsWith(no) && nv.length > no.length) { w += k[o]; delete k[o]; }
        else if (no.startsWith(nv) && no.length > nv.length) { k[o] += w; w = 0; v = o; break; } }
    }
    k[v] = (k[v] || 0) + w;
    const vs = (vistos[f] ||= {}); (vs[v] ||= new Set()).add(lectura);
    for (const o of Object.keys(vs)) if (o !== v && !(o in k)) { for (const x of vs[o]) vs[v].add(x); delete vs[o]; }   // la lectura completa hereda las imágenes de la cortada
    const [top, second = ['', 0]] = Object.entries(k).sort((a, b) => b[1] - a[1]);
    // una sugerencia de la IA no se pierde por lecturas sueltas: solo la reemplaza una lectura ya confirmada
    if (best[f]?.ia && top[0] !== best[f].v && top[1] < need(f)) return;
    best[f] = { v: top[0], n: top[1], rival: second[1], forced: best[f]?.forced && best[f].v === top[0] };
  };
  return {
    // Una imagen del recuadro: texto (alterna bloque y texto disperso), casillas L/F/V cada 3 imágenes.
    async leer(c) {
      lectura++;
      const r = await recognize(c, () => {}, n++ % 2 ? '11' : '6');
      fixLotLines(c, r.lines);
      for (const f of extractFields(r.lines).fields) if (!f.doubt && (f.conf == null || f.conf >= 55)) vote(f.field, f.value, f.conf >= 85 ? 2 : 1);
      const z = extractZone(r.lines);
      for (const f of ['lote', 'fechaFabricacion', 'vencimiento']) if (z[f] && (z[f].labelled || f !== 'lote')) vote(f, z[f].value, z[f].labelled ? 1 : 0.5);
      if (n % 3 === 0 && !(await nativeOcrEngine())) for (const f of await readBoxes(c).catch(() => [])) if (!f.doubt) vote(f.field, f.value);
      return r.text.replace(/\s+/g, ' ').trim();
    },
    // Códigos del empaque en la imagen completa (GS1: lote y fechas exactos). Devuelve los valores crudos leídos.
    async codigos(c) {
      const raw = [];
      for (const b of await readBarcodes(c)) {
        raw.push(b.value);
        if (barDone) continue;
        const g = /DataMatrix|QR|Code 128/i.test(b.format) ? parseGS1(b.value) : null;
        if (g) { if (g.gtin) vote('codigoBarras', g.gtin, 9); if (g.lote) vote('lote', g.lote, 9); if (g.venc) vote('vencimiento', g.venc, 9); if (g.fab) vote('fechaFabricacion', g.fab, 9); barDone = true; }
        else if (/^(EAN|UPC)/i.test(b.format)) { vote('codigoBarras', b.value, 9); }
      }
      return raw;
    },
    // Resultado de una lectura completa de foto (lector.js): lo no dudoso cuenta como seguro.
    desdeFoto(fields) { for (const f of fields) if (NAMES[f.field] && f.value) { vote(f.field, f.value, f.doubt ? 1 : 9); } },
    // Lote y fechas EN RELIEVE (sin tinta): nunca se dan por seguros; quedan para que el usuario los toque si coinciden.
    async relieve(c, prog) {
      const r = await leerRelieve(c, { prog });
      let n = 0;
      for (const f of r.fields || []) if (['lote', 'vencimiento', 'fechaFabricacion'].includes(f.field) && f.value && !sure(f.field)) {
        if (!best[f.field] || best[f.field].relief || best[f.field].n < 2) { best[f.field] = { v: f.value, n: 0, rival: 0, relief: true, forced: false }; n++; }
      }
      return n;
    },
    // Renglón por renglón (impresión por puntos, curvas, letra pequeña): se interpretan y se votan como lecturas normales.
    async renglones(c) {
      lectura++;
      const inf = inferir(await leerRenglones(c, { max: 4 }));
      for (const [f, v] of Object.entries(inf)) if (v && !v.deducido) vote(f, v.value, 1);
      return inf;
    },
    // Dato leído por la IA (internet): queda por confirmar; si coincide con lo que ya leyó el escáner, suma un voto.
    sugerir(f, v) {
      if (!NAMES[f] || !v) return false;
      const sin = x => x.replace(/[\s.\-\/]/g, '');
      // la IA completa una lectura cortada («07.20» → «07/2011»): gana la completa con los votos de la cortada
      if (best[f] && sin(v).length > sin(best[f].v).length && sin(v).startsWith(sin(best[f].v))) { vote(f, v, 1); return true; }
      if (sure(f)) return false;
      if (best[f] && best[f].v.replace(/\s+/g, '') === v.replace(/\s+/g, '')) { vote(f, best[f].v, 1); return true; }
      best[f] = { v, n: 0, rival: 0, ia: true, forced: false }; return true;
    },
    fijar(f, v) { if (NAMES[f] && v) { if (best[f]) best[f].ia = false; vote(f, v, 9); best[f].forced = true; } },
    forzar(f) { if (best[f]) best[f].forced = true; },
    sure, best,
    datos() { return Object.keys(NAMES).filter(f => best[f]).map(f => ({ f, label: NAMES[f] + (best[f].relief ? ' (relieve)' : best[f].ia ? ' (IA)' : ''), v: best[f].v, ok: sure(f) })); },
    lento: LOW,
  };
}
