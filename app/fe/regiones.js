// Detector de RENGLONES DE TEXTO para fotos reales (cajas, frascos, latas, blísteres, tubos):
// el lote y las fechas suelen ser pequeños, impresos por puntos (inyección de tinta) o en superficies curvas o brillantes,
// y el lector no los ve si mira la foto completa. Aquí se ubican los renglones por su textura (muchos bordes cortos en
// fila), se recortan de la foto a resolución completa, se enderezan, se amplían al tamaño que mejor lee el lector
// (~40 px de alto), se unen los puntos de la impresión y se leen uno por uno. Funciona igual con cámaras malas:
// todo el trabajo se hace sobre la foto, no depende de la calidad del sensor.
import { recognize } from './ocr.js';

function gris(src, maxSide) {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height)), W = Math.round(src.width * k), H = Math.round(src.height * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, W, H);
  const p = x.getImageData(0, 0, W, H).data; c.width = c.height = 0; const g = new Uint8ClampedArray(W * H);
  for (let i = 0; i < W * H; i++) g[i] = (p[i * 4] * 77 + p[i * 4 + 1] * 151 + p[i * 4 + 2] * 28) >> 8;
  return { g, W, H, k };
}
function morf(a, W, H, rx, ry, max) {          // dilatación (max) o erosión (min) separable con caja rx×ry
  const t = new Uint8ClampedArray(W * H), o = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = max ? 0 : 255; for (let d = -rx; d <= rx; d++) { const xx = x + d; if (xx < 0 || xx >= W) continue; const q = a[y * W + xx]; v = max ? (q > v ? q : v) : (q < v ? q : v); } t[y * W + x] = v; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = max ? 0 : 255; for (let d = -ry; d <= ry; d++) { const yy = y + d; if (yy < 0 || yy >= H) continue; const q = t[yy * W + x]; v = max ? (q > v ? q : v) : (q < v ? q : v); } o[y * W + x] = v; }
  return o;
}
function otsu(a) { const h = new Uint32Array(256); for (const v of a) h[v]++; let s = 0; for (let i = 0; i < 256; i++) s += i * h[i]; let sB = 0, wB = 0, best = 0, th = 128; const N = a.length;
  for (let t = 0; t < 256; t++) { wB += h[t]; if (!wB) continue; const wF = N - wB; if (!wF) break; sB += t * h[t]; const mB = sB / wB, mF = (s - sB) / wF, b = wB * wF * (mB - mF) ** 2; if (b > best) { best = b; th = t; } } return th; }

// Devuelve cajas de renglones en coordenadas de la imagen original: [{x,y,w,h,score}]
function renglonesEscala(src, maxSide) {
  const { g, W, H, k } = gris(src, maxSide);
  const grad = morf(g, W, H, 1, 1, true), ero = morf(g, W, H, 1, 1, false);
  const gr = new Uint8ClampedArray(W * H); for (let i = 0; i < gr.length; i++) gr[i] = grad[i] - ero[i];
  const th = Math.max(14, Math.round(otsu(gr) * 0.75)); /* más sensible: texto de bajo contraste */ const bin = new Uint8ClampedArray(W * H); for (let i = 0; i < bin.length; i++) bin[i] = gr[i] > th ? 255 : 0;
  // une los caracteres (y los puntos) de un renglón en una sola mancha horizontal
  const rx = Math.max(4, Math.round(W / 120)), ry = 1;
  const cl = morf(morf(bin, W, H, rx, ry, true), W, H, rx, ry, false);
  const lab = new Int32Array(W * H); const cajas = []; let n = 0; const st = [];
  for (let i = 0; i < cl.length; i++) {
    if (!cl[i] || lab[i]) continue; n++; let x0 = W, y0 = H, x1 = 0, y1 = 0, a = 0, on = 0; st.push(i); lab[i] = n;
    while (st.length) { const j = st.pop(), y = (j / W) | 0, x = j - y * W; a++; if (bin[j]) on++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [j - 1, j + 1, j - W, j + W]) if (q >= 0 && q < cl.length && cl[q] && !lab[q] && Math.abs((q % W) - x) <= 1) { lab[q] = n; st.push(q); } }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (h < 6 || w < 18 || w < h * 1.6 || h > H * 0.25 || w > W * 0.98) continue;
    const dens = on / (w * h); if (dens < 0.12 || dens > 0.75) continue;      // texto: ni vacío ni bloque sólido
    cajas.push({ x: x0 / k, y: y0 / k, w: w / k, h: h / k, score: w * Math.min(h, 40) * (0.5 + dens) });
  }
  return cajas;
}
// Dos escalas: la grande ve la letra pequeña; la pequeña junta la letra grande. Luego se quitan los repetidos.
export function renglones(src, { max = 14 } = {}) {
  const todas = [...renglonesEscala(src, 1100), ...renglonesEscala(src, 560)].sort((a, b) => b.score - a.score), out = [];
  const inter = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  for (const c of todas) { if (out.some(o => inter(o, c) > 0.6 * Math.min(o.w * o.h, c.w * c.h))) continue; out.push(c); if (out.length >= max) break; }
  return out;
}

// Recorta un renglón, lo amplía a ~44 px de alto, lo realza y lo lee. Devuelve líneas {text, conf, height}.
// Recorta un renglón (ampliado a ~64 px de alto) y lo lee en 3 versiones: umbral local, umbral con los puntos unidos
// (impresión por inyección) y grises con contraste. Se queda con la lectura de mayor confianza.
function recorte(src, c) {
  const m = c.h * 0.22, mx = c.h * 1.2, x = Math.max(0, c.x - mx), y = Math.max(0, c.y - m), w = Math.min(src.width - x, c.w + 2 * mx), h = Math.min(src.height - y, c.h + 2 * m);
  const k = Math.max(0.5, Math.min(4, 64 / c.h)), cv = document.createElement('canvas'); cv.width = Math.max(8, Math.round(w * k)); cv.height = Math.max(8, Math.round(h * k));
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.imageSmoothingQuality = 'high'; cx.drawImage(src, x, y, w, h, 0, 0, cv.width, cv.height); return cv;
}
function variantes(cv) {
  const W = cv.width, H = cv.height, cx = cv.getContext('2d', { willReadFrequently: true }), p = cx.getImageData(0, 0, W, H).data, g = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) g[i] = 0.3 * p[i * 4] + 0.59 * p[i * 4 + 1] + 0.11 * p[i * 4 + 2];
  const r = Math.max(6, Math.round(H / 2)), I = new Float64Array((W + 1) * (H + 1));
  for (let yy = 0; yy < H; yy++) { let s = 0; for (let xx = 0; xx < W; xx++) { s += g[yy * W + xx]; I[(yy + 1) * (W + 1) + xx + 1] = I[yy * (W + 1) + xx + 1] + s; } }
  let bin = new Uint8ClampedArray(W * H), dark = 0;
  for (let yy = 0; yy < H; yy++) { const a = Math.max(0, yy - r), b = Math.min(H, yy + r + 1);
    for (let xx = 0; xx < W; xx++) { const l = Math.max(0, xx - r), rr = Math.min(W, xx + r + 1); const mu = (I[b * (W + 1) + rr] - I[a * (W + 1) + rr] - I[b * (W + 1) + l] + I[a * (W + 1) + l]) / ((b - a) * (rr - l));
      const v = g[yy * W + xx] < mu - 8 ? 0 : 255; bin[yy * W + xx] = v; if (!v) dark++; } }
  const inv = dark > W * H * 0.5; if (inv) bin = bin.map(v => 255 - v);    // texto claro sobre fondo oscuro
  // grises estirados (sin umbral), con el texto oscuro
  let mn = 255, mx = 0; for (const v of g) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const gg = new Uint8ClampedArray(W * H); for (let i = 0; i < W * H; i++) { const v = (g[i] - mn) * 255 / Math.max(1, mx - mn); gg[i] = inv ? 255 - v : v; }
  const pinta = a => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), d = x.createImageData(W, H);
    for (let i = 0; i < W * H; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = a[i]; d.data[i * 4 + 3] = 255; } x.putImageData(d, 0, 0); return c; };
  // suavizado (une los puntos) y umbral local sobre la imagen suavizada
  const rs = Math.max(1, Math.round(H / 28)), J = new Float64Array((W + 1) * (H + 1));
  for (let yy = 0; yy < H; yy++) { let s = 0; for (let xx = 0; xx < W; xx++) { s += g[yy * W + xx]; J[(yy + 1) * (W + 1) + xx + 1] = J[yy * (W + 1) + xx + 1] + s; } }
  const caja = (I2, x0, y0, rr) => { const a = Math.max(0, y0 - rr), b = Math.min(H, y0 + rr + 1), l = Math.max(0, x0 - rr), q = Math.min(W, x0 + rr + 1); return (I2[b * (W + 1) + q] - I2[a * (W + 1) + q] - I2[b * (W + 1) + l] + I2[a * (W + 1) + l]) / ((b - a) * (q - l)); };
  const sm = new Uint8ClampedArray(W * H);
  for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) { const v = caja(J, xx, yy, rs), mu = caja(J, xx, yy, r); let o = v < mu - 6 ? 0 : 255; if (inv) o = 255 - o; sm[yy * W + xx] = o; }
  return { bin, W, H, cvs: [pinta(bin), pinta(morf(bin, W, H, 1, 1, false)), pinta(gg), pinta(sm)] };
}
const WL = '0123456789/-.:() LOTEXPVNCDMFGBAHRSJUIKQWYZ';
async function leerUno(cvs) {        // una lectura por versión (se votan después, campo por campo)
  const out = [], uno = async (c, opt) => { try { const r = await recognize(c, () => {}, '7', opt); return (r.lines || []).map(l => ({ ...l, height: Math.max(l.height || 0, 30) })); } catch { return []; } };
  for (const c of cvs) out.push(await uno(c));
  out.push(await uno(cvs[3], { tessedit_char_whitelist: WL }));                 // 5.ª: solo dígitos y signos de lote/fecha
  return out;
}
export async function leerRenglon(src, c) {
  const cv = recorte(src, c), v = variantes(cv); cv.width = cv.height = 0;
  try {
    // ¿hay varios renglones dentro? (perfil horizontal de tinta): se leen por separado
    const { bin, W, H } = v, fila = new Float32Array(H);
    for (let yy = 0; yy < H; yy++) { let c2 = 0; for (let xx = 0; xx < W; xx++) if (!bin[yy * W + xx]) c2++; fila[yy] = c2 / W; }
    const bandas = []; let ini = -1; const umbral = Math.max(0.01, Math.max(...fila) * 0.08);
    for (let yy = 0; yy <= H; yy++) { const on = yy < H && fila[yy] > umbral; if (on && ini < 0) ini = yy; if (!on && ini >= 0) { if (yy - ini >= 8) bandas.push([ini, yy]); ini = -1; } }
    if (bandas.length < 2) return await leerUno(v.cvs);
    const out = [[], [], [], [], []];
    for (const [a0, a1] of bandas) { const y0 = Math.max(0, a0 - 6), y1 = Math.min(H, a1 + 6);
      const sub = v.cvs.map(c0 => { const sc = document.createElement('canvas'); sc.width = W; sc.height = y1 - y0; sc.getContext('2d').drawImage(c0, 0, y0, W, y1 - y0, 0, 0, W, y1 - y0); return sc; });
      (await leerUno(sub)).forEach((ls, k) => out[k].push(...ls)); sub.forEach(x => { x.width = x.height = 0; }); }
    return out;
  } finally { v.cvs.forEach(x => { x.width = x.height = 0; }); }
}

const UTIL = /\d|L[O0]T|LOTE|BATCH|VENC|VENCE|EXP|CAD|FAB|MFG|ELAB|REG|INVIMA/i;
// Lee los renglones más prometedores. Devuelve [líneas versión 1, versión 2, versión 3] (cada una en orden de lectura).
export async function leerRenglones(src, { prog = () => {}, max = 10, alive = () => true } = {}) {
  const cs = renglones(src, { max }); const vs = [[], [], [], [], []];
  for (const [i, c] of cs.entries()) {
    if (!alive()) break; prog(`Leyendo renglón ${i + 1} de ${cs.length}…`);
    try { (await leerRenglon(src, c)).forEach((ls, k) => { for (const l of ls) if (l.text.trim().length >= 2 && UTIL.test(l.text)) vs[k].push({ ...l, y: c.y, x: c.x }); }); } catch { /* sigue */ }
  }
  vs.forEach(v => v.sort((a, b) => a.y - b.y || a.x - b.x));
  return vs;
}
