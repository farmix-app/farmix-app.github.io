// QUITA REFLEJOS combinando varias imágenes de la misma caja (o frasco, blíster, lata):
// el reflejo es luz que se SUMA y cambia de lugar al mover un poco la caja o el celular; el texto no.
// 1) se alinean las imágenes con la primera (desplazamiento que mejor coincide, sin contar los brillos);
// 2) en cada punto se toma la imagen con MENOS brillo (la segunda más oscura si hay 4 o más, para no sumar ruido).
// También combina una foto con flash y otra sin flash: donde el flash quema (blanco puro) se usa la que no tiene flash.
const lum = (p, i) => (p[i] * 77 + p[i + 1] * 151 + p[i + 2] * 28) >> 8;

function chico(c, W) { const k = W / c.width, o = document.createElement('canvas'); o.width = W; o.height = Math.max(1, Math.round(c.height * k));
  o.getContext('2d').drawImage(c, 0, 0, o.width, o.height); const d = o.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, o.width, o.height).data;
  const g = new Uint8ClampedArray(o.width * o.height); for (let i = 0; i < g.length; i++) g[i] = lum(d, i * 4); const r = { g, w: o.width, h: o.height, k }; o.width = o.height = 0; return r; }

// desplazamiento (en px de la imagen original) de b respecto de a
function alinear(a, b, R = 14) {
  let best = [0, 0], bv = Infinity; const { w, h } = a, m = R + 2;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    let s = 0, n = 0;
    for (let y = m; y < h - m; y += 2) for (let x = m; x < w - m; x += 2) { const va = a.g[y * w + x], vb = b.g[(y + dy) * w + x + dx]; if (va > 240 || vb > 240) continue; s += Math.abs(va - vb); n++; }
    if (n > 50 && s / n < bv) { bv = s / n; best = [dx, dy]; }
  }
  return { dx: best[0] / a.k, dy: best[1] / a.k, err: bv };
}

// imgs: canvas del mismo tamaño (cuadros seguidos del video, o fotos). Devuelve un canvas sin reflejos.
export function fusionar(imgs) {
  if (imgs.length < 2) return imgs[0];
  const W = imgs[0].width, H = imgs[0].height, ref = chico(imgs[0], Math.min(320, W));
  const desp = [{ dx: 0, dy: 0 }];
  for (let k = 1; k < imgs.length; k++) desp.push(alinear(ref, chico(imgs[k], ref.w)));
  const datos = imgs.map(c => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data);
  const out = document.createElement('canvas'); out.width = W; out.height = H; const ox = out.getContext('2d'), od = ox.createImageData(W, H), o = od.data;
  const n = imgs.length, cand = new Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let m = 0;
    for (let k = 0; k < n; k++) { const xx = Math.round(x + desp[k].dx), yy = Math.round(y + desp[k].dy); if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const i = (yy * W + xx) * 4; cand[m++] = [lum(datos[k], i), k, i]; }
    const j = (y * W + x) * 4; if (!m) { o[j] = o[j + 1] = o[j + 2] = 255; o[j + 3] = 255; continue; }
    const vs = cand.slice(0, m).sort((a, b) => a[0] - b[0]), pick = vs[m >= 4 ? 1 : 0], d = datos[pick[1]], i = pick[2];
    o[j] = d[i]; o[j + 1] = d[i + 1]; o[j + 2] = d[i + 2]; o[j + 3] = 255;
  }
  ox.putImageData(od, 0, 0); return out;
}

// Foto con flash + cuadro sin flash (alineados): donde el flash quema o deja brillo, se usa la imagen sin flash
// igualada en luz. Devuelve un canvas.
export function flashSinFlash(flash, sin) {
  const W = flash.width, H = flash.height, s2 = document.createElement('canvas'); s2.width = W; s2.height = H; s2.getContext('2d').drawImage(sin, 0, 0, W, H);
  const a = chico(flash, 320), b = chico(s2, 320), d = alinear(a, b, 16);
  const F = flash.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H), f = F.data, S = s2.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  let sf = 0, ss = 0, n = 0; for (let i = 0; i < f.length; i += 40) { const lf = lum(f, i); if (lf < 235) { sf += lf; ss += lum(S, i); n++; } }
  const g = n ? sf / Math.max(1, ss) : 1;                            // ganancia para igualar la luz de la imagen sin flash
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, lf = lum(f, i); if (lf < 232) continue;
    const xx = Math.round(x + d.dx), yy = Math.round(y + d.dy); if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
    const j = (yy * W + xx) * 4, t = Math.min(1, (lf - 232) / 18);   // mezcla suave en el borde del brillo
    for (let c = 0; c < 3; c++) f[i + c] = f[i + c] * (1 - t) + Math.min(255, S[j + c] * g) * t;
  }
  s2.width = s2.height = 0; const out = document.createElement('canvas'); out.width = W; out.height = H; out.getContext('2d').putImageData(F, 0, 0); return out;
}
