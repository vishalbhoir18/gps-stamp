// Draws a small street map straight from OpenStreetMap vector tiles (OpenMapTiles schema).
// Vector data keeps the map sharp at any photo resolution.
import { SERVICES, MAP_CREDIT } from './config.js';

const Z = 14;               // most detailed zoom level the tile server has
const SPAN = 620;           // metres shown across the map
const LAYERS = new Set(['landcover', 'landuse', 'park', 'water', 'waterway', 'aeroway', 'building', 'transportation', 'transportation_name']);

let tileUrl;                // Promise<string>
const cache = new Map();    // "x/y" -> Promise<layers>

/* ---------- Protobuf ---------- */
class Reader {
  constructor(buf, pos = 0, end = buf.length) { this.b = buf; this.p = pos; this.end = end; }
  varint() {
    let r = 0, m = 1, c;
    do { c = this.b[this.p++]; r += (c & 127) * m; m *= 128; } while (c > 127);
    return r;
  }
  each(fn) {
    while (this.p < this.end) {
      const key = this.varint(), field = Math.floor(key / 8), wire = key & 7;
      if (wire === 2) { const n = this.varint(), s = this.p; fn(field, new Reader(this.b, s, s + n)); this.p = s + n; }
      else if (wire === 0) fn(field, this.varint());
      else if (wire === 1) { fn(field, null); this.p += 8; }
      else if (wire === 5) { fn(field, null); this.p += 4; }
      else throw new Error('Unreadable map tile');
    }
  }
  text() { return new TextDecoder().decode(this.b.subarray(this.p, this.end)); }
  packed() { const out = []; while (this.p < this.end) out.push(this.varint()); return out; }
}

function parseTile(buf) {
  const out = {};
  new Reader(buf).each((f, layer) => {
    if (f !== 3) return;
    let name = '', extent = 4096;
    const keys = [], values = [], raw = [];
    layer.each((g, v) => {
      if (g === 1) name = v.text();
      else if (g === 2) raw.push(v);
      else if (g === 3) keys.push(v.text());
      else if (g === 4) { let val = null; v.each((h, x) => { val = h === 1 ? x.text() : x; }); values.push(val); }
      else if (g === 5) extent = v;
    });
    if (!LAYERS.has(name)) return;
    out[name] = { extent, features: raw.map(r => parseFeature(r, keys, values)) };
  });
  return out;
}

function parseFeature(r, keys, values) {
  const props = {}; let type = 0, lines = [];
  r.each((f, v) => {
    if (f === 2) { const t = v.packed(); for (let i = 0; i < t.length; i += 2) props[keys[t[i]]] = values[t[i + 1]]; }
    else if (f === 3) type = v;
    else if (f === 4) lines = geometry(v.packed());
  });
  return { type, props, lines };
}

function geometry(cmds) {
  const lines = []; let line, x = 0, y = 0, i = 0;
  const zig = n => (n % 2 ? -(n + 1) / 2 : n / 2);
  while (i < cmds.length) {
    const c = cmds[i++], id = c & 7, n = c >> 3;
    if (id === 7) { if (line) line.push(line[0], line[1]); continue; }
    for (let k = 0; k < n; k++) {
      x += zig(cmds[i++]); y += zig(cmds[i++]);
      if (id === 1) lines.push(line = [x, y]); else line.push(x, y);
    }
  }
  return lines;
}

/* ---------- Loading ---------- */
const project = (lat, lon) => {
  const n = 2 ** Z, s = Math.sin(lat * Math.PI / 180);
  return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
};
const tileMetres = lat => 40075016.686 * Math.cos(lat * Math.PI / 180) / 2 ** Z;

function getTile(x, y) {
  const key = `${x}/${y}`;
  if (!cache.has(key)) {
    const job = (async () => {
      tileUrl ??= fetch(SERVICES.mapTileJson).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(j => j.tiles[0]);
      const url = await tileUrl.catch(e => { tileUrl = undefined; throw e; });
      const r = await fetch(url.replace('{z}', Z).replace('{x}', x).replace('{y}', y));
      if (r.status === 204 || r.status === 404) return {};   // open sea
      if (!r.ok) throw new Error(`Map tile ${r.status}`);
      return parseTile(new Uint8Array(await r.arrayBuffer()));
    })();
    cache.set(key, job);
    job.catch(() => cache.delete(key));
    if (cache.size > 16) cache.delete(cache.keys().next().value);
  }
  return cache.get(key);
}

/** Loads what is needed to draw the map around a point. */
export async function loadMap(lat, lon) {
  if (Math.abs(lat) > 85) return null;
  const [cx, cy] = project(lat, lon), half = SPAN * 0.75 / tileMetres(lat), jobs = [];
  for (let x = Math.floor(cx - half); x <= Math.floor(cx + half); x++)
    for (let y = Math.floor(cy - half); y <= Math.floor(cy + half); y++)
      jobs.push(getTile(((x % 2 ** Z) + 2 ** Z) % 2 ** Z, y).then(layers => ({ x, y, layers })));
  return { lat, lon, tiles: await Promise.all(jobs), drawn: new Map() };
}

/* ---------- Drawing ---------- */
const ROADS = {             // [order, width in metres, colour]
  motorway: [6, 17, '#f59b2f'], trunk: [5, 15, '#f8b13c'], primary: [4, 13, '#ffd05a'], secondary: [3, 11, '#ffe08a'],
  tertiary: [2, 9.5, '#ffffff'], minor: [1, 7.5, '#ffffff'], busway: [1, 7, '#ffffff'], service: [0, 4.5, '#ffffff'], track: [0, 3.5, '#ffffff'],
};

function basemap(map, w, h) {
  const key = `${w}x${h}`;
  if (map.drawn.has(key)) return map.drawn.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'), [cx, cy] = project(map.lat, map.lon);
  const ppm = w / SPAN, size = tileMetres(map.lat) * ppm;     // pixels per metre, pixels per tile
  g.fillStyle = '#f3f1ea'; g.fillRect(0, 0, w, h);
  g.lineJoin = g.lineCap = 'round';

  const features = name => map.tiles.flatMap(t => {
    const l = t.layers[name]; if (!l) return [];
    const ox = (t.x - cx) * size + w / 2, oy = (t.y - cy) * size + h / 2, k = size / l.extent;
    return l.features.map(f => ({ ...f, ox, oy, k }));
  });
  const trace = f => {
    g.beginPath(); let seen = false;
    for (const l of f.lines) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let i = 0; i < l.length; i += 2) { x0 = Math.min(x0, l[i]); x1 = Math.max(x1, l[i]); y0 = Math.min(y0, l[i + 1]); y1 = Math.max(y1, l[i + 1]); }
      if (f.type !== 3 && (x1 * f.k + f.ox < -20 || x0 * f.k + f.ox > w + 20 || y1 * f.k + f.oy < -20 || y0 * f.k + f.oy > h + 20)) continue;
      seen = true;
      for (let i = 0; i < l.length; i += 2) g[i ? 'lineTo' : 'moveTo'](l[i] * f.k + f.ox, l[i + 1] * f.k + f.oy);
    }
    return seen;
  };
  const fill = (name, colour) => { for (const f of features(name)) { const col = colour(f.props); if (col && f.type === 3 && trace(f)) { g.fillStyle = col; g.fill('evenodd'); } } };

  fill('landcover', p => ({ wood: '#c7dfb8', grass: '#dcebc9', farmland: '#eeeccf', wetland: '#cfe4d8', sand: '#f4e9c6', rock: '#e2ddd3', ice: '#f4fafc' })[p.class]);
  fill('landuse', p => ({ residential: '#ece9e2', commercial: '#f2e6df', retail: '#f5e2dc', industrial: '#e6e3ea', school: '#f3ecd3', university: '#f3ecd3', college: '#f3ecd3', hospital: '#f8e0e0', cemetery: '#d3e2c8', stadium: '#d3ebcf', pitch: '#cfe8c4', playground: '#d9ecc6', military: '#eadfd6' })[p.class]);
  fill('park', () => '#cbe4b8');
  fill('water', p => (p.brunnel === 'tunnel' ? null : '#9ccdea'));
  for (const f of features('waterway')) if (f.type === 2 && f.props.brunnel !== 'tunnel' && trace(f)) { g.strokeStyle = '#9ccdea'; g.lineWidth = (f.props.class === 'river' ? 12 : 4) * ppm; g.stroke(); }
  fill('aeroway', () => '#dcdce2');
  g.strokeStyle = '#c6bfb1'; g.lineWidth = Math.max(0.5, 0.6 * ppm);
  for (const f of features('building')) if (f.type === 3 && trace(f)) { g.fillStyle = '#dcd6ca'; g.fill('evenodd'); g.stroke(); }

  const lines = features('transportation').filter(f => f.type === 2);
  for (const f of lines) {
    const c = f.props.class;
    if (c === 'path' && trace(f)) { g.setLineDash([4 * ppm, 5 * ppm]); g.strokeStyle = '#b08a68'; g.lineWidth = Math.max(0.8, 1.8 * ppm); g.stroke(); g.setLineDash([]); }
    if ((c === 'rail' || c === 'transit') && trace(f)) { g.strokeStyle = '#8c8f96'; g.lineWidth = Math.max(1, 3 * ppm); g.stroke(); }
  }
  const roads = lines.filter(f => ROADS[f.props.class] && f.props.brunnel !== 'tunnel').sort((a, b) => ROADS[a.props.class][0] - ROADS[b.props.class][0]);
  for (const f of roads) if (trace(f)) { g.strokeStyle = '#b9b2a4'; g.lineWidth = Math.max(1.6, (ROADS[f.props.class][1] + 2.6) * ppm); g.stroke(); }
  for (const f of roads) if (trace(f)) { g.strokeStyle = ROADS[f.props.class][2]; g.lineWidth = Math.max(0.9, ROADS[f.props.class][1] * ppm); g.stroke(); }

  labels(g, features('transportation_name'), w, h);
  map.drawn.set(key, c);
  if (map.drawn.size > 5) map.drawn.delete(map.drawn.keys().next().value);
  return c;
}

function labels(g, feats, w, h) {
  const px = Math.max(9, w * 0.05), used = new Set();
  const boxes = [{ x: w / 2, y: h / 2 - w * 0.07, r: w * 0.11 }];      // keep the pin clear
  g.font = `600 ${px}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = px * 0.28; g.strokeStyle = 'rgba(255,255,255,.92)'; g.fillStyle = '#3d4348';
  const found = [];
  for (const f of feats) {
    const name = f.props['name:en'] || f.props.name_en || f.props['name:latin'] || f.props.name || f.props.ref;
    if (!name || f.type !== 2 || /ferry|rail|transit|aerialway/.test(f.props.class)) continue;
    for (const l of f.lines) for (let i = 0; i + 3 < l.length; i += 2) {
      const x1 = l[i] * f.k + f.ox, y1 = l[i + 1] * f.k + f.oy, x2 = l[i + 2] * f.k + f.ox, y2 = l[i + 3] * f.k + f.oy;
      found.push({ name, x: (x1 + x2) / 2, y: (y1 + y2) / 2, a: Math.atan2(y2 - y1, x2 - x1), len: Math.hypot(x2 - x1, y2 - y1), major: ROADS[f.props.class]?.[0] ?? 0 });
    }
  }
  found.sort((a, b) => b.major - a.major || b.len - a.len);
  for (const s of found) {
    if (used.size >= 6) break;
    if (used.has(s.name)) continue;
    const r = g.measureText(s.name).width / 2;
    if (r * 2 > Math.max(s.len * 1.7, w * 0.28) || r > w * 0.42) continue;
    let a = s.a; if (a > Math.PI / 2) a -= Math.PI; if (a < -Math.PI / 2) a += Math.PI;
    const ex = Math.abs(Math.cos(a)) * r + px * 0.6, ey = Math.abs(Math.sin(a)) * r + px * 0.6;
    if (s.x - ex < 2 || s.x + ex > w - 2 || s.y - ey < 2 || s.y + ey > h - px * 1.8) continue;
    const dots = [-1, -0.5, 0, 0.5, 1].map(t => ({ x: s.x + Math.cos(a) * r * t, y: s.y + Math.sin(a) * r * t, r: px * 0.75 }));
    if (dots.some(d => boxes.some(b => Math.hypot(d.x - b.x, d.y - b.y) < d.r + b.r))) continue;
    boxes.push(...dots); used.add(s.name);
    g.save(); g.translate(s.x, s.y); g.rotate(a); g.strokeText(s.name, 0, 0); g.fillText(s.name, 0, 0); g.restore();
  }
}

/** Paints map, view direction, pin and credit into a box. Without map data it leaves a plain grid behind the pin. */
export function paintMap(ctx, x, y, w, h, map, heading) {
  w = Math.round(w); h = Math.round(h);
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  if (map) ctx.drawImage(basemap(map, w, h), x, y);
  else {
    ctx.fillStyle = '#e4e8ea'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#cbd2d6'; ctx.lineWidth = Math.max(1, w / 200); ctx.beginPath();
    for (let i = 1; i < 6; i++) { ctx.moveTo(x + w * i / 6, y); ctx.lineTo(x + w * i / 6, y + h); }
    for (let yy = h / 2 % (w / 6); yy < h; yy += w / 6) { ctx.moveTo(x, y + yy); ctx.lineTo(x + w, y + yy); }
    ctx.stroke();
  }
  const cx = x + w / 2, cy = y + h / 2, s = Math.min(w, h) * 0.105;
  if (heading != null) {
    const a = (heading - 90) * Math.PI / 180, R = Math.min(w, h) * 0.42;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    grad.addColorStop(0, 'rgba(11,99,196,.6)'); grad.addColorStop(1, 'rgba(11,99,196,.08)');
    ctx.fillStyle = grad; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, a - 0.5, a + 0.5); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(cx, cy, s * 0.55, s * 0.2, 0, 0, 7); ctx.fill();
  const top = cy - s * 1.65;                                    // centre of the pin's round head
  ctx.beginPath(); ctx.moveTo(cx, cy);
  ctx.bezierCurveTo(cx - s * 0.25, cy - s * 0.75, cx - s, top + s * 0.75, cx - s, top);
  ctx.arc(cx, top, s, Math.PI, 0);
  ctx.bezierCurveTo(cx + s, top + s * 0.75, cx + s * 0.25, cy - s * 0.75, cx, cy);
  ctx.fillStyle = '#d7261e'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = s * 0.17; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, top, s * 0.38, 0, 7); ctx.fill();
  if (map) {
    const f = w * 0.048;
    ctx.font = `${f}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,.82)'; ctx.fillRect(x, y + h - f * 1.6, w, f * 1.6);
    ctx.fillStyle = '#333'; ctx.fillText(MAP_CREDIT, cx, y + h - f * 0.78, w * 0.96);
  }
  ctx.restore();
}
