// Apoyo por internet para el escáner (funciona en la versión en línea y dentro de la app Android, que abre la misma página):
//  1) IA gratis (Google Gemini, nivel gratuito con la clave propia del usuario): lee la foto del empaque y devuelve los datos.
//     La clave se guarda solo en este equipo (localStorage), nunca en los datos de la cuenta ni en el visor.
//  2) Base pública del INVIMA (datos.gov.co, Código Único de Medicamentos): confirma el registro sanitario y completa
//     nombre, laboratorio, forma, principio activo y si el registro está vigente. No necesita clave.
// Todo lo que llega de la IA queda «por confirmar»: el usuario lo toca si coincide con la caja.

const K = 'fx_ia_clave', API = 'https://generativelanguage.googleapis.com/v1beta/';
export const clave = () => { try { return localStorage.getItem(K) || ''; } catch { return ''; } };
export const guardarClave = k => { try { k ? localStorage.setItem(K, k.trim()) : localStorage.removeItem(K); } catch { /* sin almacenamiento */ } modelo = null; };

let modelo = null;
// Elige el modelo «flash» de visión más reciente que la clave pueda usar (los nombres cambian con el tiempo).
async function elegirModelo(k) {
  if (modelo) return modelo;
  const r = await fetch(API + 'models?pageSize=200', { headers: { 'x-goog-api-key': k } });
  if (!r.ok) throw new Error(r.status === 400 || r.status === 403 ? 'La clave de la IA no es válida.' : 'La IA no respondió (' + r.status + ').');
  const ver = n => +((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const ms = ((await r.json()).models || []).map(m => m.name)
    .filter(n => /gemini-[\d.]+-flash/.test(n) && !/(image|tts|audio|live|native|embedding|thinking|exp)/.test(n));
  ms.sort((a, b) => ver(b) - ver(a) || (/preview/.test(a) - /preview/.test(b)) || (/lite/.test(a) - /lite/.test(b)) || a.length - b.length);
  if (!ms.length) throw new Error('La clave no tiene acceso a un modelo de visión de Gemini.');
  return (modelo = ms[0]);
}

const CAMPOS = ['nombre', 'concentracion', 'formaFarmaceutica', 'laboratorio', 'registroSanitario', 'lote', 'fechaFabricacion', 'vencimiento', 'codigoBarras'];
const PROMPT = `Eres regente de farmacia en Colombia. Lee la foto del empaque de un medicamento (caja, frasco, blíster, tubo o lata).
Devuelve SOLO los datos que se vean en la foto. Si un dato no se lee con claridad, usa null: no lo adivines ni lo completes.
- lote: el código después de LOTE, LOT, L, B.No o BATCH (también si está en relieve o impreso por puntos).
- vencimiento y fechaFabricacion: como MM/AAAA, o DD/MM/AAAA si trae día. EXP, VENCE, V o E es vencimiento; MFG, FAB, F o P es fabricación.
- registroSanitario: tal como aparece (por ejemplo «INVIMA 2019M-0012345-R1»).
- codigoBarras: los dígitos impresos bajo el código de barras.`;

// imagen: data URL JPEG. Devuelve {campo: valor} solo con lo leído.
export async function leerConIA(imagen) {
  const k = clave(); if (!k) throw new Error('Falta la clave gratuita de la IA.');
  const m = await elegirModelo(k);
  const props = Object.fromEntries(CAMPOS.map(c => [c, { type: 'STRING', nullable: true }]));
  const body = { contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: 'image/jpeg', data: imagen.split(',')[1] } }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: props } } };
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30000);
  let r;
  try { r = await fetch(API + m + ':generateContent', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k }, body: JSON.stringify(body) }); }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'La IA tardó demasiado. Intenta de nuevo.' : 'Sin conexión a internet.'); }
  finally { clearTimeout(t); }
  if (r.status === 429) throw new Error('Se alcanzó el límite gratuito de la IA por ahora. Espera un minuto.');
  if (!r.ok) { modelo = null; throw new Error('La IA no respondió (' + r.status + ').'); }
  const j = await r.json(), txt = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '{}';
  let d; try { d = JSON.parse(txt.replace(/^```(json)?|```$/g, '')); } catch { d = {}; }
  const out = {};
  for (const c of CAMPOS) { const v = d[c] == null ? '' : String(d[c]).trim(); if (v && !/^(null|n\/?a|no visible|-)$/i.test(v)) out[c] = v; }
  return out;
}

// ---------- INVIMA (datos.gov.co) ----------
const CUM = 'https://www.datos.gov.co/resource/i7cb-raxc.json';
const q = s => String(s).replace(/'/g, "''");
// registro: «INVIMA 2019M-0012345-R1» (o parte); nombre: texto del medicamento. Devuelve [{producto, titular, registro, estado, forma, principios, via, atc}]
export async function buscarInvima({ registro = '', nombre = '' } = {}) {
  let where = '';
  const R = registro.toUpperCase(), m1 = R.match(/(\d{4})\s*M\s*-?\s*(\d{5,8})/), m2 = R.match(/\d{6,8}/);
  const num = m1 ? m1[1] + 'M-' + m1[2] : m2 ? m2[0] : '';
  if (num) where = `upper(registrosanitario) like '%${q(num)}%'`;
  else if (nombre) {
    const ws = nombre.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^A-Z0-9]+/).filter(w => w.length > 2 && !/^(MG|ML|TABLETAS?|CAPSULAS?|CAJA|POR|CON|JARABE|SOLUCION|SUSPENSION)$/.test(w)).slice(0, 3);
    if (!ws.length) return [];
    where = ws.map(w => `upper(producto) like '%${q(w)}%'`).join(' AND ');
  } else return [];
  const r = await fetch(CUM + '?$limit=200&$where=' + encodeURIComponent(where));
  if (!r.ok) throw new Error('La base del INVIMA no respondió (' + r.status + ').');
  const g = new Map();
  for (const x of await r.json()) {
    const k = x.expediente || x.registrosanitario;
    const e = g.get(k) || { producto: x.producto, titular: x.titular, registro: x.registrosanitario, estado: x.estadoregistro, forma: x.formafarmaceutica, via: x.viaadministracion, atc: x.descripcionatc, principios: new Set(), componentes: [] };
    if (x.principioactivo && !e.componentes.some(c => c.nombre === x.principioactivo)) e.componentes.push({ nombre: x.principioactivo, cantidad: (x.cantidad || '').replace('.', ','), unidad: x.unidadmedida || '' });
    if (x.principioactivo) e.principios.add(x.principioactivo + (x.cantidad ? ' ' + x.cantidad + ' ' + (x.unidadmedida || '') : '').trimEnd());
    g.set(k, e);
  }
  return [...g.values()].map(e => ({ ...e, principios: [...e.principios] })).sort((a, b) => (b.estado === 'Vigente') - (a.estado === 'Vigente')).slice(0, 5);
}
