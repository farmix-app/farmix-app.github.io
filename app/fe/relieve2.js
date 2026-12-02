// Lectura RÁPIDA de lote y fechas EN RELIEVE (troquelado sin tinta) para el escáner en vivo de FARMIX.
// Idea: el relieve no tiene color, solo luz y sombra en sus bordes; la sombra es la derivada de la altura en la
// dirección de la luz. Si se ACUMULA (integra) la imagen en esa dirección se recupera la forma de los caracteres
// como trazos llenos, que el lector de texto sí reconoce. Como no se sabe de dónde viene la luz, se prueban
// 4 direcciones (y el sentido se decide solo) y se queda la que mejor se lee. Tarda ~1-3 s en vez de ~20 s.
// Lo leído en relieve NUNCA se da por seguro: siempre queda para que el usuario lo confirme.
import { recognize } from './ocr.js';
import { extractFields, extractZone } from './extract.js';

function blur(src, W, H, r) {                 // promedio en caja (imagen integral)
  const I = new Float64Array((W + 1) * (H + 1)), o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) { let s = 0; for (let x = 0; x < W; x++) { s += src[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + s; } }
  for (let y = 0; y < H; y++) { const a = Math.max(0, y - r), b = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) { const l = Math.max(0, x - r), rr = Math.min(W, x + r + 1);
      o[y * W + x] = (I[b * (W + 1) + rr] - I[a * (W + 1) + rr] - I[b * (W + 1) + l] + I[a * (W + 1) + l]) / ((b - a) * (rr - l)); } }
  return o;
}
function integrate(d, W, H, dx, dy, keep = 0.99) {         // suma acumulada a lo largo de (dx, dy)
  const h = new Float32Array(W * H);
  const ys = dy >= 0 ? [0, H, 1] : [H - 1, -1, -1], xs = dx >= 0 ? [0, W, 1] : [W - 1, -1, -1];
  for (let y = ys[0]; y !== ys[1]; y += ys[2]) for (let x = xs[0]; x !== xs[1]; x += xs[2]) {
    const px = x - dx, py = y - dy, prev = px >= 0 && px < W && py >= 0 && py < H ? h[py * W + px] : 0;
    h[y * W + x] = prev * keep + d[y * W + x];      // keep: olvida poco a poco (evita que la deriva crezca)
  }
  return h;
}
function toCanvas(v, W, H, onlyScore = false) {                  // normaliza, umbral de Otsu y texto oscuro sobre blanco
  const smp = []; for (let i = 0; i < v.length; i += 7) smp.push(v[i]); smp.sort((p, q) => p - q);
  const mn = smp[Math.floor(smp.length * 0.01)], mx = smp[Math.floor(smp.length * 0.99)];   // se ignoran los extremos
  const k = 255 / Math.max(1e-6, mx - mn), hist = new Uint32Array(256), g = new Uint8ClampedArray(W * H);
  for (let i = 0; i < v.length; i++) { const q = Math.max(0, Math.min(255, (v[i] - mn) * k | 0)); g[i] = q; hist[q]++; }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, th = 128; const N = W * H;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = N - wB; if (!wF) break; sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, b = wB * wF * (mB - mF) ** 2; if (b > best) { best = b; th = t; } }
  let mu = sum / N, vt = 0; for (let i = 0; i < 256; i++) vt += hist[i] * (i - mu) ** 2;
  if (onlyScore) return best / Math.max(1, vt);   // 0-1: qué tan clara es la separación trazo / fondo
  let fg = 0; for (let i = 0; i < N; i++) if (g[i] > th) fg++;
  const textHigh = fg < N / 2;                 // el texto es la minoría de la imagen
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), id = x.createImageData(W, H);
  for (let i = 0; i < N; i++) { const on = textHigh ? g[i] > th : g[i] <= th, p = on ? 0 : 255; id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = p; id.data[i * 4 + 3] = 255; }
  x.putImageData(id, 0, 0); return c;
}
const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
const WL = '0123456789/-.:ABCDEFGHIJKLMNOPQRSTUVWXYZ ';

// src: canvas con la zona del lote y las fechas. Devuelve {lines, fields, zone, canvas (mejor reconstrucción)}.
// Ubica la zona con textura de relieve (bordes débiles sin tinta) para leer solo esa parte, ampliada.
function ubicar(src) {
  const k = Math.min(1, 700 / src.width), W = Math.round(src.width * k), H = Math.round(src.height * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, W, H);
  const p = x.getImageData(0, 0, W, H).data; c.width = c.height = 0;
  const g = new Float32Array(W * H); for (let i = 0; i < W * H; i++) g[i] = 0.3 * p[i * 4] + 0.59 * p[i * 4 + 1] + 0.11 * p[i * 4 + 2];
  const bg = blur(g, W, H, 6), e = new Float32Array(W * H);
  for (let i = 0; i < e.length; i++) e[i] = Math.abs(g[i] - bg[i]);
  const srt = Float32Array.from(e).sort(), mad = srt[Math.floor(srt.length / 2)] || 1;
  const ink = new Float32Array(e.length); for (let i = 0; i < e.length; i++) if (e[i] > mad * 20) ink[i] = 1;
  const inkW = blur(ink, W, H, 3); for (let i = 0; i < e.length; i++) if (inkW[i] > 0) e[i] = 0;   // sin tinta impresa ni sus bordes
  const E = blur(e, W, H, Math.round(W / 50)); let m = 0, v = 0; for (const a of E) m += a; m /= E.length; for (const a of E) v += (a - m) ** 2; const sd = Math.sqrt(v / E.length);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) if (E[y * W + xx] > m + 1.5 * sd) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0 || (x1 - x0) * (y1 - y0) > 0.7 * W * H) return null;
  const mx = (x1 - x0) * 0.12 + 8, my = (y1 - y0) * 0.25 + 8;
  return { x: Math.max(0, (x0 - mx) / k), y: Math.max(0, (y0 - my) / k), w: Math.min(W, x1 + mx) / k - Math.max(0, (x0 - mx) / k), h: Math.min(H, y1 + my) / k - Math.max(0, (y0 - my) / k) };
}

export async function leerRelieve(src0, opts = {}) {
  const z = ubicar(src0);
  if (z && z.w > 40 && z.h > 20) {
    const k = Math.min(3, 800 / z.w, 360 / z.h), c = document.createElement('canvas'); c.width = Math.round(z.w * k); c.height = Math.round(z.h * k);
    c.getContext('2d').drawImage(src0, z.x, z.y, z.w, z.h, 0, 0, c.width, c.height);
    try { const r = await leerZona(c, opts); if (r.fields.length) return { ...r, zona: z }; } finally { c.width = c.height = 0; }
  }
  return leerZona(src0, opts);
}

async function leerZona(src, { prog = () => {}, alive = () => true } = {}) {
  const k = Math.min(1, 1100 / src.width), W = Math.round(src.width * k), H = Math.round(src.height * k);
  const c0 = document.createElement('canvas'); c0.width = W; c0.height = H; const x0 = c0.getContext('2d', { willReadFrequently: true }); x0.drawImage(src, 0, 0, W, H);
  const p = x0.getImageData(0, 0, W, H).data; c0.width = c0.height = 0;
  const g = new Float32Array(W * H); for (let i = 0; i < W * H; i++) g[i] = 0.3 * p[i * 4] + 0.59 * p[i * 4 + 1] + 0.11 * p[i * 4 + 2];
  const rb = Math.max(10, Math.round(W / 40));
  let bg = blur(g, W, H, rb); const d = new Float32Array(W * H);
  for (let i = 0; i < d.length; i++) d[i] = g[i] - bg[i];
  // La tinta impresa (nombre, logos) contrasta mucho más que el relieve: se marca, se reemplaza por el tono del papel
  // y se vuelve a calcular el fondo; así no deja halos ni estelas al integrar.
  const mag = Float32Array.from(d, Math.abs).sort(), mad = mag[Math.floor(mag.length / 2)] || 1, lim = mad * 20;
  const sat = new Float32Array(d.length); for (let i = 0; i < d.length; i++) if (g[i] >= 250) sat[i] = 1;
  const satD = blur(sat, W, H, 5);             // reflejo = mancha saturada grande (no el brillo fino del borde de un trazo)
  const ink = new Float32Array(d.length); for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > lim || satD[i] > 0.85) ink[i] = 1;   // tinta o reflejo
  const inkW = blur(ink, W, H, 4);
  // tono del papel cerca de cada mancha: promedio local de lo que NO es tinta
  const gp = new Float32Array(g.length), wp = new Float32Array(g.length);
  for (let i = 0; i < g.length; i++) if (!(inkW[i] > 0)) { gp[i] = g[i]; wp[i] = 1; }
  const bgp = blur(gp, W, H, rb), bwp = blur(wp, W, H, rb);
  for (let i = 0; i < g.length; i++) if (inkW[i] > 0) g[i] = bwp[i] > 0.05 ? bgp[i] / bwp[i] : bg[i];
  bg = blur(g, W, H, rb);
  for (let i = 0; i < d.length; i++) d[i] = inkW[i] > 0 ? 0 : g[i] - bg[i];
  { const ds = blur(d, W, H, Math.max(1, Math.round(W / 350))); d.set(ds); }   // quita el grano del papel (si se integra, se vuelve rayas)
  const R = Math.max(10, Math.round(W / 40));   // del orden de la altura de un carácter: quita estelas largas
  const cands = [];
  for (const [dx, dy] of DIRS) for (const keep of [0.96, 0.99]) {   // 4 direcciones de luz × 2 largos de trazo
    if (!alive()) break;
    const h = integrate(d, W, H, dx, dy, keep);
    for (const RR of [R, R * 2]) {                                   // × 2 tamaños de letra
      const lo = blur(h, W, H, RR), sv = new Float32Array(W * H);
      for (let i = 0; i < sv.length; i++) sv[i] = h[i] - lo[i];
      const sm = blur(sv, W, H, 1); cands.push({ sm, sep: toCanvas(sm, W, H, true) });
    }
    await new Promise(r => setTimeout(r));
  }
  for (const sg of [1, -1]) {                  // sombra directa (sin integrar): sirve para trazos finos y luz frontal
    const sm = blur(Float32Array.from(d, v => sg * v), W, H, Math.max(1, Math.round(W / 250)));
    cands.push({ sm, sep: toCanvas(sm, W, H, true), directa: true });
  }
  cands.sort((a, b) => b.sep - a.sep);
  let best = null; const votos = {};
  const NI = 3, ND = 1;
  const elegidos = [...cands.filter(c => !c.directa).slice(0, NI), ...cands.filter(c => c.directa).slice(0, ND)];
  for (const cd of elegidos) {          // las 3 reconstrucciones integradas más prometedoras + la mejor sombra directa
    if (!alive()) break;
    prog('Leyendo el relieve…');
    const c = toCanvas(cd.sm, W, H);
    for (const psm of ['6']) {
      const r = await recognize(c, () => {}, psm, { tessedit_char_whitelist: WL });
      const lines = (r.lines || []).filter(l => l.text.replace(/\s/g, '').length >= 3).map(l => ({ ...l, relief: true }));
      const z = extractZone(lines), f = extractFields(lines).fields.filter(x => ['lote', 'vencimiento', 'fechaFabricacion'].includes(x.field));
      for (const x of f) { const k2 = x.field + '|' + x.value; votos[k2] = (votos[k2] || 0) + 1; }
      for (const k3 of ['lote', 'vencimiento', 'fechaFabricacion']) if (z[k3] && z[k3].value && (k3 !== 'lote' || z[k3].labelled)) { const k2 = k3 + '|' + z[k3].value; votos[k2] = (votos[k2] || 0) + 0.5; }
      const score = (r.confidence || 0) + (z.lote ? 25 : 0) + (z.vencimiento ? 25 : 0) + f.length * 10;
      if (!best || score > best.score) { if (best && best.canvas !== c) best.canvas.width = best.canvas.height = 0; best = { score, lines, zone: z, canvas: c, conf: r.confidence }; }
    }
    if (best.canvas !== c) c.width = c.height = 0;
    const tiene = f => Object.keys(votos).some(k2 => k2.startsWith(f + '|'));
    if (tiene('lote') && tiene('vencimiento') && (best.conf || 0) >= 70) break;   // ya están los dos y con buena confianza
  }
  if (best) {   // por campo, el valor más votado entre direcciones y modos de lectura
    const out = {}; for (const [k2, n] of Object.entries(votos)) { const [f, v] = k2.split('|'); if (!out[f] || n > out[f].n) out[f] = { n, v }; }
    best.fields = Object.entries(out).map(([field, o]) => ({ field, value: o.v, votos: o.n, relief: true }));
  }
  return best || { lines: [], zone: {}, fields: [], canvas: null, score: 0 };
}
