// Lays out and paints the information strip that goes below the photo or video.
import { paintMap } from './map.js';

const FONT = '"Bahnschrift","DIN Alternate","Roboto Condensed","sans-serif-condensed","Avenir Next Condensed","Arial Narrow",system-ui,sans-serif';
const THEMES = {
  dark:   { bg: '#1d2023', cap: '#ffc20e', title: '#ffffff', text: '#d5dade', label: '#9da7ad', value: '#ffffff', time: '#ffc20e' },
  light:  { bg: '#ffffff', cap: '#ffc20e', title: '#1d2023', text: '#3b4348', label: '#68727a', value: '#1d2023', time: '#1d2023' },
  yellow: { bg: '#ffc20e', cap: '#1d2023', title: '#1d2023', text: '#33300f', label: '#5c4a08', value: '#1d2023', time: '#1d2023' },
  green:  { bg: '#00613a', cap: '#ffffff', title: '#ffffff', text: '#e0f0e8', label: '#b5d9c8', value: '#ffffff', time: '#ffffff' },
};
const SIZES = { s: 0.84, m: 1, l: 1.18 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const two = n => String(n).padStart(2, '0');

/* ---------- Formatting ---------- */
export function formatDate(time, offset, style) {
  const d = new Date(time.getTime() + offset * 60000);
  const day = d.getUTCDate(), m = d.getUTCMonth(), y = d.getUTCFullYear();
  const date = { long: `${day} ${MONTHS[m]} ${y}`, dmy: `${two(day)}/${two(m + 1)}/${y}`, mdy: `${two(m + 1)}/${two(day)}/${y}`, iso: `${y}-${two(m + 1)}-${two(day)}` }[style];
  return `${DAYS[d.getUTCDay()]}, ${date}`;
}
export function formatClock(time, offset, clock) {
  const d = new Date(time.getTime() + offset * 60000), h = d.getUTCHours(), ms = `${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
  return clock === '24' ? `${two(h)}:${ms}` : `${h % 12 || 12}:${ms} ${h < 12 ? 'AM' : 'PM'}`;
}
export function formatOffset(offset) {
  const a = Math.abs(offset);
  return `GMT${offset < 0 ? '-' : '+'}${two(Math.floor(a / 60))}:${two(a % 60)}`;
}
export function formatCoord(v, axis, style) {
  if (style !== 'dms') return `${v.toFixed(6)}°`;
  const tenths = Math.round(Math.abs(v) * 36000), d = Math.floor(tenths / 36000), m = Math.floor(tenths % 36000 / 600), s = (tenths % 600 / 10).toFixed(1);
  return `${d}°${two(m)}'${s.padStart(4, '0')}"${axis === 'lat' ? (v < 0 ? 'S' : 'N') : (v < 0 ? 'W' : 'E')}`;
}

/* ---------- Text helpers ---------- */
function wrap(ctx, text, width, max) {
  const lines = []; let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= width || !line) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  const cut = s => { while (s.length > 1 && ctx.measureText(`${s}…`).width > width) s = s.slice(0, -1); return `${s.trimEnd().replace(/,$/, '')}…`; };
  if (lines.length > max) lines.splice(max - 1, Infinity, cut(lines.slice(max - 1).join(' ')));
  return lines.map(l => (ctx.measureText(l).width > width ? cut(l) : l));
}

/* ---------- Layout ---------- */
function layout(ctx, W, H, data, s, k) {
  const u = Math.min(W, H * 1.15) / 100 * (SIZES[s.size] ?? 1) * k, t = THEMES[s.theme] ?? THEMES.dark;
  const hasFix = data.lat != null && data.lon != null, hasMap = s.map && hasFix;
  const cap = Math.max(2, 0.9 * u), pad = 2.8 * u, mapW = hasMap ? Math.min(31 * u, W * 0.36) : 0, left = mapW + pad, avail = W - left - pad;
  const split = avail / u > 86 && !!((s.address && (data.title || data.address)) || data.note), gap = 4 * u, colW = split ? (avail - gap) * 0.5 : avail;
  const ops = [];
  const font = (size, weight = 400) => `${weight} ${size}px ${FONT}`;
  const column = x => ({ x, y: 0 });

  const line = (col, str, size, weight, colour, lead = 1.3) => {
    ops.push({ str, x: col.x, y: col.y + size * lead * 0.5, font: font(size, weight), colour }); col.y += size * lead;
  };
  const block = (col, str, size, weight, colour, max, shrink = 1) => {
    ctx.font = font(size, weight);
    const w = ctx.measureText(str).width;
    if (w > colW && w * shrink <= colW) size *= colW / w * 0.995;
    ctx.font = font(size, weight);
    for (const l of wrap(ctx, str, colW, max)) line(col, l, size, weight, colour);
  };
  // Label and value pairs that flow onto new lines when the row is full.
  const flow = (col, items, size) => {
    if (!items.length) return;
    let x = 0; const lead = size * 1.42;
    for (const it of items) {
      ctx.font = font(size); const lw = it.label ? ctx.measureText(`${it.label} `).width : 0;
      ctx.font = font(size, 600); const w = lw + ctx.measureText(it.reserve ?? it.value).width;
      if (x && x + w > colW) { x = 0; col.y += lead; }
      if (it.label) ops.push({ str: it.label, x: col.x + x, y: col.y + lead / 2, font: font(size), colour: t.label });
      ops.push({ str: it.value, x: col.x + x + lw, y: col.y + lead / 2, font: font(size, 600), colour: t.value });
      x += w + 2.6 * u;
    }
    col.y += lead;
  };

  const a = column(left), b = split ? column(left + colW + gap) : a;
  if (s.address && data.title) block(a, data.title, 4.5 * u, 700, t.title, 2, 0.74);
  if (s.address && data.address) block(a, data.address, 2.9 * u, 400, t.text, split ? 3 : 2);
  if (split && data.note) { a.y += 0.7 * u; block(a, data.note, 3 * u, 600, t.title, 2); }

  if (!split && a.y) a.y += 0.7 * u;
  if (s.datetime) {
    const off = data.offset ?? -data.time.getTimezoneOffset(), zone = data.noZone ? '' : formatOffset(off);
    const str = `${formatDate(data.time, off, s.dateFormat)}  ${formatClock(data.time, off, s.clock)}`;
    let size = 3.5 * u; ctx.font = font(size, 600);
    const wide = ctx.measureText(`${str.replace(/\d/g, '0')} `).width; ctx.font = font(size * 0.78);
    const zw = ctx.measureText(zone).width, room = Math.min(1, colW / (wide + zw)); size *= room;
    ops.push({ str: zone, x: b.x + wide * room, y: b.y + size * 0.71, font: font(size * 0.78), colour: t.label });
    line(b, str, size, 600, t.time, 1.42);
  }
  if (hasFix && s.coords) flow(b, [{ label: 'Lat', value: formatCoord(data.lat, 'lat', s.coordFormat) }, { label: 'Long', value: formatCoord(data.lon, 'lon', s.coordFormat) }], 3.15 * u);
  if (!hasFix && s.coords) flow(b, [{ label: 'Location', value: 'not available' }], 3.15 * u);

  const more = [];
  if (s.elevation && data.elevation != null) more.push({ label: 'Elevation', value: `${Math.round(data.elevation)} m` });
  else if (s.elevation && data.gpsAltitude != null) more.push({ label: 'GPS altitude', value: `${Math.round(data.gpsAltitude)} m` });
  if (s.accuracy && data.accuracy != null) more.push({ label: 'Accuracy', value: `±${Math.max(1, Math.round(data.accuracy))} m` });
  if (s.heading && data.heading != null) { const h = Math.round(data.heading) % 360; more.push({ label: 'Facing', value: `${COMPASS[Math.round(h / 45) % 8]} ${h}°`, reserve: 'NW 000°' }); }
  if (s.weather && data.weather) {
    const w = data.weather;
    more.push({ label: w.text, value: `${Math.round(w.temperature)}°C` }, { label: 'Humidity', value: `${Math.round(w.humidity)}%` }, { label: 'Wind', value: `${Math.round(w.wind)} km/h` });
  }
  flow(b, more, 2.7 * u);
  if (!split && data.note) { a.y += 0.5 * u; block(a, data.note, 3 * u, 600, t.title, 2); }

  const content = Math.max(a.y, b.y, hasMap ? 23 * u : 0, 3 * u), height = Math.ceil((cap + content + pad * 1.7) / 2) * 2;
  const used = Math.max(a.y, b.y);
  return { W, height, cap, pad, mapW, ops, t, top: cap + (height - cap - used) / 2 };
}

/**
 * Prepares a strip for a picture of W x H pixels.
 * With fixedHeight the content is fitted into exactly that height (needed while a video is being recorded).
 */
export function planStrip(ctx, W, H, data, settings, fixedHeight) {
  let plan = layout(ctx, W, H, data, settings, 1);
  if (fixedHeight) {
    for (let k = 0.96; plan.height > fixedHeight && k > 0.4; k -= 0.04) plan = layout(ctx, W, H, data, settings, k);
    plan.top += (fixedHeight - plan.height) / 2; plan.height = fixedHeight;
  }
  plan.map = data.map; plan.heading = settings.heading ? data.heading : null;
  return plan;
}

export function paintStrip(ctx, y, plan) {
  const { W, height, cap, mapW, ops, t, top } = plan;
  ctx.save(); ctx.translate(0, y);
  ctx.fillStyle = t.bg; ctx.fillRect(0, 0, W, height);
  if (mapW) paintMap(ctx, 0, cap, mapW, height - cap, plan.map, plan.heading);
  ctx.fillStyle = t.cap; ctx.fillRect(0, 0, W, cap);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const o of ops) { ctx.font = o.font; ctx.fillStyle = o.colour; ctx.fillText(o.str, o.x, top + o.y); }
  ctx.restore();
}

/** The centred part of a w x h picture that fills a shape of the given aspect: x, y, width, height. */
export function cover(w, h, aspect) {
  const cw = aspect ? Math.min(w, h * aspect) : w, ch = aspect ? Math.min(h, w / aspect) : h;
  return [(w - cw) / 2, (h - ch) / 2, cw, ch];
}

/** Draws the picture, cropped to W x H if its shape differs, with the strip below it. Resizes the canvas to fit both. */
export function compose(canvas, source, W, H, data, settings) {
  const ctx = canvas.getContext('2d'), plan = planStrip(ctx, W, H, data, settings);
  canvas.width = W; canvas.height = H + plan.height;
  ctx.drawImage(source, ...cover(source.videoWidth || source.width, source.videoHeight || source.height, W / H), 0, 0, W, H);
  paintStrip(ctx, H, plan);
}
