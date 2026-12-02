// RÓTULOS de FARMIX (herramienta de FARMA-ETIQUETA adaptada): varios lotes o productos, cada uno con su propio tamaño
// y cantidad; formatos guardados («Mis formatos»); campos de FARMIX (unidades, estante, INVIMA, código y QR del lote);
// hoja A4, Carta u Oficio; vista previa fiel en milímetros; impresión, PDF vectorial y Word editable.
// Sin campos de uso clínico (servicios hospitalarios).
import { SIZES, LABEL_FIELDS, PAPERS, layoutLabel, runs } from './labels.js';

const FONT = 'Arial, Helvetica, sans-serif', n3 = v => +(+v).toFixed(3);
const escX = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const FORMATOS_BASE = SIZES.map(([n, w, h]) => ({ id: 'b:' + n, nombre: `${n} · ${w} × ${h} mm`, w, h, base: true }));
const CAMPOS_DEF = { nombre: true, lote: true, vencimiento: true, registroSanitario: true, laboratorio: false, unidades: true, ubicacion: true, codigo: true, qr: true };
const fechaDMA = f => { const m = String(f || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (f || ''); };

function cfgGuardada() { const c = (data.config ||= {}); c.rotulos ||= { formatos: [], papel: 'A4', borde: true, campos: { ...CAMPOS_DEF } }; c.rotulos.campos = { ...CAMPOS_DEF, ...c.rotulos.campos }; return c.rotulos; }
const todosFormatos = R => [...FORMATOS_BASE, ...R.formatos];

// Registro de FARMIX → campos del motor de rótulos
export function desdeLote(l) {
  const e = (data.estantes || []).find(x => x.id === l.estanteId);
  return { id: 'L:' + l.id, nombre: l.producto, lote: l.lote, vencimiento: fechaDMA(l.vence), registroSanitario: l.registro || '', laboratorio: l.titular || '',
    unidades: l.cantidad != null && l.cantidad !== '' ? String(l.cantidad) : '', ubicacion: e ? e.codigo + (e.nombre ? ' · ' + e.nombre : '') : '', codigo: l.codigo || '', qrTexto: l.codigo || '' };
}
export function desdeProducto(v, i) {
  return { id: 'V:' + i, nombre: v.producto, lote: v.lote || '', vencimiento: fechaDMA(v.fecha), registroSanitario: v.registro || '', laboratorio: v.titular || '',
    unidades: v.cantidad ? String(v.cantidad) : '', ubicacion: '', codigo: v.loteQR || '', qrTexto: v.loteQR || '' };
}

function matrizQR(texto) { if (!texto || !window.qrcode) return null; const q = qrcode(0, 'M'); q.addData(texto); q.make(); const n = q.getModuleCount(), m = [];
  for (let r = 0; r < n + 2; r++) { const row = []; for (let c = 0; c < n + 2; c++) row.push(r > 0 && c > 0 && r <= n && c <= n ? q.isDark(r - 1, c - 1) : false); m.push(row); } return m; }

// Distribución de un rótulo con QR a la izquierda (si cabe legible) y el texto a la derecha.
function disponer(rec, f, campos) {
  const { w, h } = f, P = Math.max(0.7, Math.min(3, Math.min(w, h) * 0.07));
  const m = campos.qr ? matrizQR(rec.qrTexto) : null; let qr = null, avisos = [];
  if (m) { const side = Math.min(h - 2 * P, w * 0.42); if (side / m.length >= 0.33) qr = { s: side, m }; else avisos.push(`El QR no se lee bien en ${w} × ${h} mm; se omitió. Use un tamaño mayor.`); }
  const tw = qr ? w - qr.s - P : w, lay = layoutLabel(rec, { w: tw, h, fields: campos });
  const off = qr ? qr.s + P * 0.6 : 0, items = lay.items.map(it => ({ ...it, x: it.x + off }));
  if (qr) items.push({ t: 'qr', x: P, y: (h - qr.s) / 2, s: qr.s, m: qr.m });
  return { items, w, h, avisos: [...avisos, ...lay.warnings] };
}
function rotuloSVG(L, borde) {
  let s = borde ? `<rect x="0.1" y="0.1" width="${n3(L.w - 0.2)}" height="${n3(L.h - 0.2)}" rx="0.8" fill="none" stroke="#555" stroke-width="0.15" stroke-dasharray="1 0.6"/>` : '';
  for (const it of L.items) {
    if (it.t === 'qr') { const c = it.s / it.m.length; s += `<g shape-rendering="crispEdges">`; it.m.forEach((row, r) => row.forEach((on, k) => { if (on) s += `<rect x="${n3(it.x + k * c)}" y="${n3(it.y + r * c)}" width="${n3(c + 0.01)}" height="${n3(c + 0.01)}"/>`; })); s += `</g>`; }
    else if (it.t === 'text') s += `<text x="${n3(it.x)}" y="${n3(it.y)}" font-size="${n3(it.size)}" text-anchor="middle"${it.bold ? ' font-weight="bold"' : ''}${it.mono ? ' letter-spacing="0.08em"' : ''}>${escX(it.text)}</text>`;
    else s += `<g shape-rendering="crispEdges">` + runs(it.bits).map(([a, n]) => `<rect x="${n3(it.x + a * it.mw)}" y="${n3(it.y)}" width="${n3(n * it.mw)}" height="${n3(it.h)}"/>`).join('') + `</g>`;
  }
  return s;
}
// Acomoda rótulos de distintos tamaños en la hoja: de izquierda a derecha y de arriba abajo (renglones de estantería).
function paginar(rots, pw, ph, mg = 8, gap = 2) {
  const pages = []; let pg = [], x = mg, y = mg, rowH = 0;
  for (const r of rots) {
    if (r.w > pw - 2 * mg || r.h > ph - 2 * mg) continue;
    if (x + r.w > pw - mg + 0.01) { x = mg; y += rowH + gap; rowH = 0; }
    if (y + r.h > ph - mg + 0.01) { pages.push(pg); pg = []; x = mg; y = mg; rowH = 0; }
    pg.push({ ...r, x, y }); x += r.w + gap; rowH = Math.max(rowH, r.h);
  }
  if (pg.length) pages.push(pg);
  return pages;
}
const paginaSVG = (pg, pw, ph, borde, fisico) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pw} ${ph}" ${fisico ? `width="${pw}mm" height="${ph}mm"` : ''} font-family="${FONT}" fill="#000">`
  + pg.map(r => `<g transform="translate(${n3(r.x)} ${n3(r.y)})">${rotuloSVG(r.L, borde)}</g>`).join('') + `</svg>`;

let estado = null;   // {items:[{rec, fmt, qty}], R}
export function abrirRotulos(recs, titulo = 'Rótulos') {
  const R = cfgGuardada(), fmts = todosFormatos(R), def = R.ultimo && fmts.find(f => f.id === R.ultimo) ? R.ultimo : 'b:Mediano';
  estado = { items: recs.map(rec => ({ rec, fmt: def, qty: 1 })), R };
  const w = node(`<div class="rt">
    <div class="rt-items"></div>
    <div class="rt-bar"><button type="button" class="btn btn-soft btn-sm" data-add>${icon('plus')}Agregar lotes o productos</button>
      <label class="rt-sel">Mismo tamaño para todos <select data-todos><option value="">—</option></select></label></div>
    <div class="rt-pick" hidden></div>
    <details class="rt-cfg"><summary>Campos, hoja y formatos</summary>
      <div class="rt-campos">${LABEL_FIELDS.map(([k, l]) => `<label><input type="checkbox" data-c="${k}" ${R.campos[k] ? 'checked' : ''}> ${l}</label>`).join('')}</div>
      <div class="rt-hoja"><label>Hoja <select data-papel>${Object.keys(PAPERS).map(p => `<option ${R.papel === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <label><input type="checkbox" data-borde ${R.borde ? 'checked' : ''}> Línea de corte</label></div>
      <div class="rt-mis"><b>Mis formatos</b><div class="rt-fl"></div>
        <div class="rt-nuevo"><input data-fn placeholder="Nombre (ej.: Caja grande)" maxlength="40"><input data-fw type="number" min="10" max="200" placeholder="Ancho mm"><input data-fh type="number" min="8" max="280" placeholder="Alto mm"><button type="button" class="btn btn-soft btn-sm" data-fg>Guardar formato</button></div></div>
    </details>
    <div class="rt-avisos"></div><div class="rt-res muted small"></div><div class="rt-prev"></div></div>`);
  const optF = sel => todosFormatos(estado.R).map(f => `<option value="${f.id}" ${f.id === sel ? 'selected' : ''}>${esc(f.nombre)}</option>`).join('');
  const pintarItems = () => {
    const box = w.querySelector('.rt-items');
    box.innerHTML = estado.items.length ? '' : '<p class="muted">Agrega lotes o productos para hacer sus rótulos.</p>';
    estado.items.forEach((it, i) => {
      const row = node(`<div class="rt-it"><div class="rt-n"><b>${esc(it.rec.nombre || 'Sin nombre')}</b><small>${it.rec.lote ? 'Lote ' + esc(it.rec.lote) : ''}${it.rec.vencimiento ? ' · vence ' + esc(it.rec.vencimiento) : ''}</small></div>
        <select aria-label="Tamaño">${optF(it.fmt)}</select><input type="number" min="1" max="500" value="${it.qty}" aria-label="Cantidad de rótulos" inputmode="numeric"><button type="button" class="btn btn-ghost btn-sm" aria-label="Quitar">✕</button></div>`);
      const [sel, qty, del] = [row.querySelector('select'), row.querySelector('input'), row.querySelector('button')];
      sel.onchange = () => { it.fmt = sel.value; estado.R.ultimo = sel.value; save(); calcular(); };
      qty.oninput = () => { it.qty = Math.max(1, Math.min(500, Math.round(+qty.value) || 1)); calcular(); };
      del.onclick = () => { estado.items.splice(i, 1); pintarItems(); calcular(); };
      box.appendChild(row);
    });
    w.querySelector('[data-todos]').innerHTML = '<option value="">—</option>' + optF('');
  };
  const pintarMis = () => {
    const fl = w.querySelector('.rt-fl');
    fl.innerHTML = estado.R.formatos.length ? '' : '<span class="muted small">Aún no tienes formatos propios.</span>';
    estado.R.formatos.forEach((f, i) => { const c = node(`<span class="rt-chip">${esc(f.nombre)} <button type="button" aria-label="Eliminar formato">✕</button></span>`);
      c.querySelector('button').onclick = () => { estado.R.formatos.splice(i, 1); estado.items.forEach(it => { if (it.fmt === f.id) it.fmt = 'b:Mediano'; }); save(); pintarMis(); pintarItems(); calcular(); }; fl.appendChild(c); });
  };
  let trabajo = null;
  const calcular = () => {
    const R = estado.R, fmts = todosFormatos(R), [pw, ph] = PAPERS[R.papel] || PAPERS.A4, rots = [], avisos = new Set();
    for (const it of estado.items) {
      const f = fmts.find(x => x.id === it.fmt) || FORMATOS_BASE[1], L = disponer(it.rec, f, R.campos);
      L.avisos.forEach(a => avisos.add(`${it.rec.nombre}: ${a}`));
      if (f.w > pw - 16 || f.h > ph - 16) avisos.add(`${it.rec.nombre}: ${f.w} × ${f.h} mm no cabe en la hoja ${R.papel}.`);
      for (let k = 0; k < it.qty; k++) rots.push({ w: f.w, h: f.h, L });
    }
    const pages = paginar(rots, pw, ph); trabajo = { pages, pw, ph, borde: R.borde, total: rots.length };
    w.querySelector('.rt-avisos').innerHTML = [...avisos].map(a => `<div class="note">${esc(a)}</div>`).join('');
    w.querySelector('.rt-res').textContent = rots.length ? `${rots.length} rótulo(s) en ${pages.length} hoja(s) ${R.papel}.` : '';
    w.querySelector('.rt-prev').innerHTML = pages.slice(0, 6).map((p, i) => `<div class="rt-pg"><span>Hoja ${i + 1} de ${pages.length}</span>${paginaSVG(p, pw, ph, R.borde, false)}</div>`).join('')
      + (pages.length > 6 ? `<p class="muted small">Se muestran las primeras 6 hojas.</p>` : '');
    she && she.querySelectorAll('[data-sal]').forEach(b => { b.disabled = !rots.length; });
  };
  w.querySelectorAll('[data-c]').forEach(c => c.onchange = () => { estado.R.campos[c.dataset.c] = c.checked; save(); calcular(); });
  w.querySelector('[data-papel]').onchange = e => { estado.R.papel = e.target.value; save(); calcular(); };
  w.querySelector('[data-borde]').onchange = e => { estado.R.borde = e.target.checked; save(); calcular(); };
  w.querySelector('[data-todos]').onchange = e => { if (!e.target.value) return; estado.items.forEach(it => it.fmt = e.target.value); estado.R.ultimo = e.target.value; save(); pintarItems(); calcular(); };
  w.querySelector('[data-fg]').onclick = () => {
    const n = w.querySelector('[data-fn]').value.trim(), fw = +w.querySelector('[data-fw]').value, fh = +w.querySelector('[data-fh]').value;
    if (!n || !(fw >= 10 && fw <= 200) || !(fh >= 8 && fh <= 280)) { toast('Escribe un nombre, el ancho (10 a 200 mm) y el alto (8 a 280 mm)'); return; }
    estado.R.formatos.push({ id: 'u:' + uid(), nombre: `${n} · ${fw} × ${fh} mm`, w: fw, h: fh }); save(); pintarMis(); pintarItems(); toast('Formato guardado');
    w.querySelectorAll('.rt-nuevo input').forEach(x => x.value = '');
  };
  w.querySelector('[data-add]').onclick = () => elegir(w, recs => { recs.forEach(rec => { if (!estado.items.some(it => it.rec.id === rec.id)) estado.items.push({ rec, fmt: estado.R.ultimo || 'b:Mediano', qty: 1 }); }); pintarItems(); calcular(); });
  const bImp = mkBtn(icon('print') + 'Imprimir', 'btn-primary', () => imprimir(trabajo)), bPdf = mkBtn('PDF', 'btn-soft', () => pdf(trabajo)), bDoc = mkBtn('Word', 'btn-soft', () => word(trabajo));
  [bImp, bPdf, bDoc].forEach(b => b.setAttribute('data-sal', ''));
  const she = openSheet({ title: titulo, body: w, foot: [mkBtn('Cerrar', 'btn-soft', closeSheet), bDoc, bPdf, bImp] });
  pintarItems(); pintarMis(); calcular();
}

function bajar(nombre, blob) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = nombre; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); toast('Archivo descargado: ' + nombre); }
// Selector de lotes y productos dentro de la misma ventana
function elegir(w, listo) {
  const box = w.querySelector('.rt-pick'); if (!box.hidden) { box.hidden = true; return; }
  const op = [...(data.lotes || []).filter(l => l.estado !== 'en_vencidos').map(desdeLote), ...(data.vencimientos || []).map(desdeProducto)];
  if (!op.length) { toast('Aún no hay lotes ni productos registrados'); return; }
  const sel = new Set();
  box.innerHTML = `<input type="search" placeholder="Buscar medicamento o lote" class="rt-busca"><div class="rt-lista"></div><div class="rt-pick-b"></div>`;
  const pinta = q => { q = (q || '').toLowerCase(); const l = box.querySelector('.rt-lista'); l.innerHTML = '';
    op.filter(r => (r.nombre + ' ' + r.lote).toLowerCase().includes(q)).slice(0, 300).forEach(r => { const it = node(`<label class="rt-op"><input type="checkbox" ${sel.has(r.id) ? 'checked' : ''}> <span><b>${esc(r.nombre)}</b>${r.lote ? ' · Lote ' + esc(r.lote) : ''}${r.vencimiento ? ' · ' + esc(r.vencimiento) : ''}</span></label>`);
      it.querySelector('input').onchange = e => e.target.checked ? sel.add(r.id) : sel.delete(r.id); l.appendChild(it); }); };
  box.querySelector('input').oninput = e => pinta(e.target.value); pinta('');
  box.querySelector('.rt-pick-b').appendChild(mkBtn('Agregar seleccionados', 'btn-primary btn-sm', () => { listo(op.filter(r => sel.has(r.id))); box.hidden = true; }));
  box.hidden = false;
}

function imprimir(t) {
  if (!t || !t.total) return; let p = document.getElementById('lblPrint'); if (!p) { p = document.createElement('div'); p.id = 'lblPrint'; document.body.appendChild(p); }
  p.innerHTML = t.pages.map(pg => `<div class="rt-hoja-imp">${paginaSVG(pg, t.pw, t.ph, t.borde, true)}</div>`).join('');
  let st = document.getElementById('rtPage'); if (!st) { st = document.createElement('style'); st.id = 'rtPage'; document.head.appendChild(st); }
  st.textContent = `@media print{@page{size:${t.pw}mm ${t.ph}mm;margin:0}body.print-lbl #lblPrint{display:block!important}.rt-hoja-imp{page-break-after:always;break-after:page;width:${t.pw}mm;height:${t.ph}mm}.rt-hoja-imp svg{display:block}}`;
  document.body.classList.add('print-lbl'); const fin = () => { document.body.classList.remove('print-lbl'); removeEventListener('afterprint', fin); }; addEventListener('afterprint', fin);
  setTimeout(() => { try { print(); } catch { /* sin diálogo */ } setTimeout(fin, 1500); }, 80);
}
async function cargar(src, glob) { if (window[glob]) return; await new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('No se pudo cargar ' + src)); document.head.appendChild(s); }); }
async function pdf(t) {
  if (!t || !t.total) return; await cargar('vendor/jspdf-4.2.1.umd.min.js', 'jspdf');
  const { jsPDF } = window.jspdf, doc = new jsPDF({ unit: 'mm', format: [t.pw, t.ph], orientation: t.pw > t.ph ? 'l' : 'p' });
  t.pages.forEach((pg, i) => { if (i) doc.addPage([t.pw, t.ph], t.pw > t.ph ? 'l' : 'p');
    for (const r of pg) {
      if (t.borde) { doc.setLineDashPattern([1, 0.6], 0); doc.setDrawColor(85); doc.setLineWidth(0.15); doc.roundedRect(r.x + 0.1, r.y + 0.1, r.w - 0.2, r.h - 0.2, 0.8, 0.8); doc.setLineDashPattern([], 0); }
      for (const it of r.L.items) {
        if (it.t === 'qr') { const c = it.s / it.m.length; doc.setFillColor(0); it.m.forEach((row, a) => row.forEach((on, b) => { if (on) doc.rect(r.x + it.x + b * c, r.y + it.y + a * c, c + 0.01, c + 0.01, 'F'); })); }
        else if (it.t === 'text') { doc.setFont('helvetica', it.bold ? 'bold' : 'normal'); doc.setFontSize(it.size / 0.3528); doc.text(it.text, r.x + it.x, r.y + it.y, { align: 'center' }); }
        else { doc.setFillColor(0); runs(it.bits).forEach(([a, n]) => doc.rect(r.x + it.x + a * it.mw, r.y + it.y, n * it.mw, it.h, 'F')); }
      }
    } });
  bajar('farmix-rotulos-' + hoyISO() + '.pdf', doc.output('blob'));
}
async function word(t) {
  if (!t || !t.total) return; await cargar('fe/vendor/docx.iife.min.js', 'docx');
  const D = window.docx, tw = mm => Math.round(mm * 56.7), secciones = [];
  const qrPNG = async (m, px = 240) => { const c = document.createElement('canvas'); c.width = c.height = px; const x = c.getContext('2d'), k = px / m.length; x.fillStyle = '#fff'; x.fillRect(0, 0, px, px); x.fillStyle = '#000';
    m.forEach((row, a) => row.forEach((on, b) => { if (on) x.fillRect(Math.floor(b * k), Math.floor(a * k), Math.ceil(k), Math.ceil(k)); })); const b = await new Promise(r => c.toBlob(r, 'image/png')); return new Uint8Array(await b.arrayBuffer()); };
  for (const pg of t.pages) {
    const filas = []; for (const r of pg) { const f = filas.find(f => Math.abs(f.y - r.y) < 0.5); f ? f.r.push(r) : filas.push({ y: r.y, r: [r] }); }
    const hijos = [];
    for (const f of filas) {
      const celdas = [];
      for (const r of f.r) {
        const par = [];
        const q = r.L.items.find(i => i.t === 'qr'); if (q) par.push(new D.Paragraph({ children: [new D.ImageRun({ type: 'png', data: await qrPNG(q.m), transformation: { width: Math.round(q.s * 3.78), height: Math.round(q.s * 3.78) } })] }));
        r.L.items.filter(i => i.t === 'text').forEach(i => par.push(new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { after: 0 }, children: [new D.TextRun({ text: i.text, bold: !!i.bold, size: Math.max(8, Math.round(i.size / 0.3528 * 2)), font: 'Arial' })] })));
        celdas.push(new D.TableCell({ width: { size: tw(r.w), type: D.WidthType.DXA }, children: par.length ? par : [new D.Paragraph('')], margins: { top: 60, bottom: 60, left: 80, right: 80 } }));
      }
      hijos.push(new D.Table({ rows: [new D.TableRow({ height: { value: tw(Math.max(...f.r.map(r => r.h))), rule: D.HeightRule.EXACT }, children: celdas })] }), new D.Paragraph({ spacing: { after: 0 }, children: [] }));
    }
    secciones.push({ properties: { page: { size: { width: tw(t.pw), height: tw(t.ph) }, margin: { top: tw(8), bottom: tw(8), left: tw(8), right: tw(8) } } }, children: hijos });
  }
  const blob = await D.Packer.toBlob(new D.Document({ sections: secciones }));
  bajar('farmix-rotulos-' + hoyISO() + '.docx', blob);
}
