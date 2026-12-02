// Lector de empaques de FARMA-ETIQUETA (1.24.1, versiones web, Windows y Android) adaptado a FARMIX en línea.
// Misma cadena de lectura que «Escanear fotografía» de FARMA-ETIQUETA:
//   1) lectura completa de la foto  2) casillas L / F / V  3) segunda lectura dispersa  4) lectura por partes ampliadas
//   5) texto girado  6) lote y fechas en relieve  7) imagen realzada  8) verificación de lote y fechas con una segunda lectura
//   + código GS1 (DataMatrix / QR del empaque) si el navegador tiene lector de códigos.
// Regla de FARMA-ETIQUETA que se conserva: nada dudoso se da por seguro; lo dudoso queda como sugerencia para revisar.
// En la app Android de FARMA-ETIQUETA el texto lo lee Google ML Kit; en el navegador y en Windows, Tesseract (local, sin internet).
import { recognize, nativeOcrEngine, initOCR } from './ocr.js';
import { extractFields } from './extract.js';
import { readBoxes, mergeBoxes } from './boxes.js';
import { leerRelieve } from './relieve2.js';
import { readTiles } from './tiles.js';
import { fixLotLines } from './glyphs.js';
import { verifyFields } from './verify.js';
import { processFile, blobToCanvas, freeCanvas, enhance } from './photos.js';
import { readBarcodes, parseGS1 } from './barcode.js';
import { LOW } from './perf.js';
import { leerRenglones } from './regiones.js';
import { inferir } from './inferir.js';

const LD = ['lote', 'vencimiento', 'fechaFabricacion'];
async function morePasses(canvas, o, prog, alive = () => true, hiSrc = null) {
  const miss = f => !o.fields.some(x => x.field === f && !x.doubt);
  const need = () => alive() && (miss('lote') || miss('vencimiento'));
  const merge = (r, note, doubt, anyHit = false) => {
    const e2 = extractFields(r.lines);
    for (const f of LD) {
      const hit = e2.fields.find(x => x.field === f && (anyHit || !x.doubt));
      if (miss(f) && hit) { o.fields = o.fields.filter(x => x.field !== f).concat({ ...hit, doubt, checked: hit.checked && !doubt, notes: [...hit.notes, note] }); if (f === 'vencimiento') o.warnings = []; }
    }
    o.res.text += '\n— Lectura adicional —\n' + r.text;
  };
  // Primero las casillas impresas (L, F, V): recortes pequeños, rápidos de leer.
  const native = await nativeOcrEngine();
  if (!native && alive()) { try { mergeBoxes(o.fields, await readBoxes(canvas, t => prog(t))); } catch { /* sin casillas legibles */ } if (!miss('vencimiento')) o.warnings = []; }
  // (con el lector nativo la «segunda lectura dispersa» daría lo mismo que la primera: se omite)
  if (!native && need()) merge(await recognize(canvas, (t, f) => prog('Segunda lectura (lote y fechas)…', f), true), 'Detectado en una segunda lectura de la imagen.', false);
  // Texto pequeño o aislado que la lectura de la página completa no detectó: lectura por partes ampliadas (solo Tesseract).
  if (!native && need()) {
    try {
      const t = await readTiles(canvas, x => prog(x), alive, hiSrc);
      const e1 = extractFields(t.lines).fields, e2 = t.alt ? extractFields(t.alt).fields : [];
      for (const f of LD) {
        const a = e1.find(x => x.field === f), b = e2.find(x => x.field === f);
        if (!miss(f) || !a) continue;
        const differ = b && b.value.replace(/\s/g, '') !== a.value.replace(/\s/g, '');
        const hit = { ...a, doubt: a.doubt || differ, checked: !(a.doubt || differ), alt: differ ? b.value : null,
          notes: [...a.notes, 'Leído en una zona ampliada de la foto.', ...(differ ? [`Otra lectura de la misma zona dio «${b.value}»: confusión probable entre letras y números (B/8, O/0, G/6). Elija la que coincide con el empaque.`] : [])] };
        o.fields = o.fields.filter(x => x.field !== f).concat(hit);
        if (f === 'vencimiento') o.warnings = [];
      }
      o.res.text += '\n— Lectura por partes —\n' + t.lines.map(l => l.text).join('\n');
    } catch { /* sin texto adicional */ }
  }
  // Texto GIRADO (solapas con lote y fechas en vertical): si se ve una etiqueta de lote o fecha sin su valor, se lee la foto girada.
  // Apple Vision no lee texto a 90°: en iPhone se prueba siempre girada si aún faltan datos.
  // ML Kit ya lee texto girado: la lectura de la foto girada solo se hace con Apple Vision o con Tesseract.
  if (native !== 'mlkit' && need() && (native === 'vision' || /\b(?:LOTE?|LOT|VENC\w*|VENCE|PREP\w*|F\.\s?V|F\.\s?F|EXP)\b/i.test(o.res.text))) {
    for (const deg of [90, 270]) {
      if (!need()) break;
      prog(`Leyendo el texto girado (${deg}°)…`);
      const k = Math.min(1, 2200 / Math.max(canvas.width, canvas.height)), rc = document.createElement('canvas');
      rc.width = Math.round(canvas.height * k); rc.height = Math.round(canvas.width * k);
      const x = rc.getContext('2d'); x.translate(rc.width / 2, rc.height / 2); x.rotate(deg * Math.PI / 180);
      x.drawImage(canvas, -canvas.width * k / 2, -canvas.height * k / 2, canvas.width * k, canvas.height * k);
      try { const rr = await recognize(rc, () => {}, '3'); fixLotLines(rc, rr.lines); merge(rr, `Leído en la foto girada ${deg}°: compárelo con el empaque.`, true, true); }
      catch { /* sin texto girado */ } finally { freeCanvas(rc); }
    }
  }
  // Lote y fechas EN RELIEVE (troquelados sin tinta): siempre quedan pendientes de revisión, nunca se dan por seguros.
  // Es la lectura más pesada: en teléfonos lentos no se hace sola (para esos casos está «Escanear lote y fechas»).
  if (need()) {
    try {
      const rr = await leerRelieve(canvas, { prog: t => prog(t) });
      for (const f of rr.fields || []) if (LD.includes(f.field) && miss(f.field)) {
        o.fields = o.fields.filter(x => x.field !== f.field).concat({ field: f.field, label: { lote: 'Número de lote', vencimiento: 'Fecha de vencimiento', fechaFabricacion: 'Fecha de fabricación' }[f.field], value: f.value, conf: null, doubt: true, checked: false,
          notes: ['Leído en RELIEVE (marcado sin tinta), reconstruyendo los caracteres a partir de la luz y la sombra. Compárelo con el empaque.'] });
        if (f.field === 'vencimiento') o.warnings = [];
      }
      if (rr.lines?.length) o.res.text += '\n— Lectura en relieve —\n' + rr.lines.map(l => l.text).join('\n');
    } catch { /* sin texto en relieve */ }
  }
  if (!(LOW && native) && need()) {
    prog('Realzando la imagen…');
    const ec = enhance(canvas);
    try { merge(await recognize(ec, (t, f) => prog('Tercera lectura con imagen realzada…', f), true), 'Leído tras realzar la imagen (impresión tenue o por puntos): este tipo de lectura falla con frecuencia. Compárelo carácter por carácter con el empaque antes de marcarlo.', true); }
    finally { freeCanvas(ec); }
  }
}


// file: imagen (JPG, PNG, WEBP). prog(texto, fraccion). Devuelve {fields, warnings, text, quality, gs1, secs}.
export async function leerEmpaque(file, prog = () => {}) {
  const t0 = performance.now();
  const p = await processFile(file, t => prog(t));
  const src = p.hi || p.blob;
  let canvas;
  try {
    if (!(await nativeOcrEngine())) {   // con Google ML Kit (app Android) no hace falta descargar Tesseract
      prog('Preparando el lector de texto (la primera vez descarga unos 15 MB)…');
      await initOCR((t, f) => prog(t, f));
    }
    const side = (await nativeOcrEngine()) ? (LOW ? 2400 : 3200) : (LOW ? 1800 : 2200);
    canvas = await blobToCanvas(src, side);
    prog('Leyendo el texto del empaque…');
    const res = await recognize(canvas, (t, f) => prog(t, f));
    fixLotLines(canvas, res.lines);                              // B u 8: se decide por la forma del carácter
    const o = { ...extractFields(res.lines), res, baseW: canvas.width, baseH: canvas.height };
    await morePasses(canvas, o, prog, () => true, src);
    await verifyFields(o.fields, src, o.baseW, t => prog(t));
    // Renglones pequeños, impresos por puntos o en superficies curvas: se ubican, se amplían y se leen uno por uno
    // en varias versiones; luego se interpretan (LOT, B.No, E:, P:, símbolos, fechas en cualquier formato).
    if (!o.fields.some(f => f.field === 'lote' && !f.doubt) || !o.fields.some(f => f.field === 'vencimiento' && !f.doubt)) {
      try {
        const hc = await blobToCanvas(src, 3000); const vs = await leerRenglones(hc, { prog: t => prog(t) }); freeCanvas(hc);
        const inf = inferir(vs), NOM = { lote: 'Número de lote', vencimiento: 'Fecha de vencimiento', fechaFabricacion: 'Fecha de fabricación' };
        for (const [f, v] of Object.entries(inf)) {
          if (!v) continue; const cur = o.fields.find(x => x.field === f);
          if (cur && !cur.doubt) continue;
          if (cur && cur.value.replace(/\s/g, '') === v.value.replace(/\s/g, '')) { cur.doubt = false; cur.checked = true; cur.notes = [...(cur.notes || []), 'Confirmado por la lectura renglón por renglón.']; continue; }
          o.fields = o.fields.filter(x => x.field !== f).concat({ field: f, label: NOM[f], value: v.value, conf: null, doubt: v.deducido || v.votos < 3, checked: !(v.deducido || v.votos < 3),
            notes: [v.deducido ? 'Deducido: fecha sin etiqueta (la más tardía se toma como vencimiento). Compárelo con el empaque.' : `Leído renglón por renglón (coincide en ${v.votos} lecturas).`] });
        }
        o.res.text += '\n— Lectura por renglones —\n' + (vs[0] || []).map(l => l.text).join('\n');
      } catch { /* sin renglones legibles */ }
    }
    // Código GS1 del empaque: trae lote y vencimiento exactos.
    let gs1 = null;
    try {
      for (const b of await readBarcodes(canvas)) { const g = parseGS1(b.value); if (g && (g.lote || g.venc)) { gs1 = g; break; } }
    } catch { /* sin lector de códigos */ }
    if (gs1) {
      const put = (field, label, value) => { if (!value) return; o.fields = o.fields.filter(x => x.field !== field).concat({ field, label, value, conf: 100, doubt: false, checked: true, notes: ['Leído del código GS1 del empaque (dato exacto).'] }); };
      put('lote', 'Número de lote', gs1.lote); put('vencimiento', 'Fecha de vencimiento', gs1.venc); put('fechaFabricacion', 'Fecha de fabricación', gs1.fab);
    }
    return { fields: o.fields, warnings: o.warnings || [], text: o.res.text, quality: p.quality, gs1, secs: ((performance.now() - t0) / 1000).toFixed(1) };
  } finally { freeCanvas(canvas); }
}
