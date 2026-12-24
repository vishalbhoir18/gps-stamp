// Reads the location and time stored inside photos and videos, and writes them into saved JPEGs.

/* ---------- Reading ---------- */
/** Returns { lat, lon, altitude, heading, time, offset }, with only the parts the file contains. */
export async function readMetadata(file) {
  try { return file.type.startsWith('video/') ? await readVideo(file) : await readPhoto(file); }
  catch (e) { console.warn('Metadata:', e.message); return {}; }
}

async function readPhoto(file) {
  const b = new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer());
  for (let i = 0; i + 14 < b.length; i++) {      // "Exif\0\0" followed by a TIFF header; works for JPEG and HEIC
    if (b[i] === 0x45 && b[i + 1] === 0x78 && b[i + 2] === 0x69 && b[i + 3] === 0x66 && !b[i + 4] && !b[i + 5] && (b[i + 6] === 0x49 || b[i + 6] === 0x4d) && b[i + 6] === b[i + 7])
      return readTiff(new DataView(b.buffer, i + 6));
  }
  return {};
}

function readTiff(v) {
  const le = v.getUint16(0) === 0x4949, u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le);
  const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  const ifd = at => {
    const tags = {};
    for (let i = 0, n = u16(at); i < n; i++) {
      const e = at + 2 + i * 12, type = u16(e + 2), count = u32(e + 4), size = (SIZE[type] ?? 1) * count, p = size > 4 ? u32(e + 8) : e + 8;
      if (p + size > v.byteLength) continue;
      if (type === 2) { let s = ''; for (let k = 0; k < count; k++) { const c = v.getUint8(p + k); if (!c) break; s += String.fromCharCode(c); } tags[u16(e)] = s; }
      else tags[u16(e)] = Array.from({ length: Math.min(count, 8) }, (_, k) => type === 5 ? u32(p + k * 8) / u32(p + k * 8 + 4) : type === 10 ? v.getInt32(p + k * 8, le) / v.getInt32(p + k * 8 + 4, le) : type === 3 ? u16(p + k * 2) : type === 4 ? u32(p + k * 4) : v.getUint8(p + k));
    }
    return tags;
  };
  const root = ifd(u32(4)), exif = root[0x8769] ? ifd(root[0x8769][0]) : {}, gps = root[0x8825] ? ifd(root[0x8825][0]) : {}, out = {};
  const deg = (a, ref, neg) => (a?.length >= 3 ? (a[0] + a[1] / 60 + a[2] / 3600) * (ref === neg ? -1 : 1) : NaN);
  const lat = deg(gps[2], gps[1], 'S'), lon = deg(gps[4], gps[3], 'W');
  if (validCoords(lat, lon) && (lat || lon)) {
    out.lat = lat; out.lon = lon;
    if (Number.isFinite(gps[6]?.[0])) out.altitude = gps[6][0] * (gps[5]?.[0] === 1 ? -1 : 1);
    if (Number.isFinite(gps[17]?.[0])) out.heading = gps[17][0] % 360;
  }
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(exif[0x9003] || exif[0x9004] || root[0x0132] || '');
  if (m && +m[1]) {
    const o = /^([+-])(\d\d):(\d\d)/.exec(exif[0x9011] || exif[0x9010] || '');
    const p = m.slice(1).map(Number); p[1]--;
    if (o) { out.offset = (+o[2] * 60 + +o[3]) * (o[1] === '-' ? -1 : 1); out.time = new Date(Date.UTC(...p) - out.offset * 60000); }
    else { out.time = new Date(...p); out.noZone = true; }          // clock time only, zone unknown
  }
  return out;
}

// MP4 and MOV files keep both facts in the "moov" box.
async function readVideo(file) {
  for (let at = 0; at + 16 <= file.size;) {
    const h = new DataView(await file.slice(at, at + 16).arrayBuffer());
    let size = h.getUint32(0); const type = String.fromCharCode(...new Uint8Array(h.buffer, 4, 4));
    if (size === 1) size = Number(h.getBigUint64(8)); if (size === 0) size = file.size - at;
    if (size < 8) break;
    if (type === 'moov') {
      const b = new Uint8Array(await file.slice(at, at + Math.min(size, 40 << 20)).arrayBuffer()), text = new TextDecoder('latin1').decode(b), out = {};
      const place = /([+-]\d{2}\.\d{3,})([+-]\d{3}\.\d{3,})([+-]\d+(?:\.\d+)?)?/.exec(text);
      if (place && validCoords(+place[1], +place[2]) && (+place[1] || +place[2])) { out.lat = +place[1]; out.lon = +place[2]; if (place[3]) out.altitude = +place[3]; }
      const loci = text.indexOf('loci');                         // the 3GPP way of storing the same thing
      if (out.lat == null && loci > 0) {
        const p = text.indexOf('\0', loci + 10) + 2, v = new DataView(b.buffer), lon = v.getInt32(p) / 65536, lat = v.getInt32(p + 4) / 65536;
        if (validCoords(lat, lon) && (lat || lon)) { out.lat = lat; out.lon = lon; }
      }
      const m = text.indexOf('mvhd');
      if (m > 0) {
        const v = new DataView(b.buffer, m + 4), secs = v.getUint8(0) === 1 ? Number(v.getBigUint64(4)) : v.getUint32(4), ms = (secs - 2082844800) * 1000;
        if (ms > 0 && ms < Date.now() + 864e5) out.time = new Date(ms);
      }
      return out;
    }
    at += size;
  }
  return {};
}

export const validCoords = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/* ---------- Writing ---------- */
/** Adds location and time to a JPEG so gallery apps can place it on their map too. */
export async function tagJpeg(blob, d) {
  const src = new Uint8Array(await blob.arrayBuffer());
  if (src[0] !== 0xff || src[1] !== 0xd8) return blob;
  const off = d.offset ?? -d.time.getTimezoneOffset(), pad = n => String(n).padStart(2, '0');
  const stamp = (t, sep = ' ') => `${t.getUTCFullYear()}:${pad(t.getUTCMonth() + 1)}:${pad(t.getUTCDate())}${sep}${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}`;
  const local = stamp(new Date(d.time.getTime() + off * 60000)), zone = `${off < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
  const ascii = s => ({ type: 2, bytes: [...new TextEncoder().encode(s), 0] });
  const ints = (type, size, list) => { const v = new DataView(new ArrayBuffer(size * list.length)); list.forEach((n, i) => (size === 2 ? v.setUint16(i * 2, n) : v.setUint32(i * 4, n))); return { type, bytes: [...new Uint8Array(v.buffer)], count: list.length }; };
  const ratio = (...n) => { const r = ints(5, 4, n.flatMap(([a, b]) => [a, b])); r.count = n.length; return r; };
  const dms = x => { const t = Math.round(Math.abs(x) * 3600 * 10000), deg = Math.floor(t / 36e6), min = Math.floor(t % 36e6 / 6e5); return ratio([deg, 1], [min, 1], [t % 6e5, 10000]); };

  const gps = {};
  if (d.lat != null) {
    Object.assign(gps, { 0: { type: 1, bytes: [2, 3, 0, 0] }, 1: ascii(d.lat < 0 ? 'S' : 'N'), 2: dms(d.lat), 3: ascii(d.lon < 0 ? 'W' : 'E'), 4: dms(d.lon) });
    const alt = d.elevation ?? d.gpsAltitude;
    if (alt != null) { gps[5] = { type: 1, bytes: [alt < 0 ? 1 : 0] }; gps[6] = ratio([Math.round(Math.abs(alt) * 100), 100]); }
    if (!d.noZone) gps[7] = ratio([d.time.getUTCHours(), 1], [d.time.getUTCMinutes(), 1], [d.time.getUTCSeconds(), 1]);
    if (d.heading != null) { gps[16] = ascii('M'); gps[17] = ratio([Math.round(d.heading * 100) % 36000, 100]); }
    if (!d.noZone) gps[29] = ascii(stamp(d.time).slice(0, 10));
    if (d.accuracy != null) gps[31] = ratio([Math.round(d.accuracy * 100), 100]);
  }
  const exif = { 0x9000: { type: 7, bytes: [48, 50, 51, 50] }, 0x9003: ascii(local), 0x9004: ascii(local), ...(!d.noZone && { 0x9010: ascii(zone), 0x9011: ascii(zone) }) };
  const root = { 0x0131: ascii('GPS Stamp App by VB'), 0x0132: ascii(local), 0x8769: ints(4, 4, [0]) };
  if (d.lat != null) root[0x8825] = ints(4, 4, [0]);

  const room = tags => 6 + Object.keys(tags).length * 12 + Object.values(tags).reduce((n, t) => n + (t.bytes.length > 4 ? t.bytes.length + (t.bytes.length & 1) : 0), 0);
  const exifAt = 8 + room(root), gpsAt = exifAt + room(exif);
  root[0x8769] = ints(4, 4, [exifAt]); if (root[0x8825]) root[0x8825] = ints(4, 4, [gpsAt]);
  const tiff = new Uint8Array(gpsAt + (d.lat != null ? room(gps) : 0)), v = new DataView(tiff.buffer);
  tiff.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]);
  const write = (tags, at) => {
    const ids = Object.keys(tags).map(Number).sort((a, b) => a - b); let data = at + 6 + ids.length * 12;
    v.setUint16(at, ids.length);
    ids.forEach((id, i) => {
      const e = at + 2 + i * 12, t = tags[id];
      v.setUint16(e, id); v.setUint16(e + 2, t.type); v.setUint32(e + 4, t.count ?? t.bytes.length);
      if (t.bytes.length > 4) { v.setUint32(e + 8, data); tiff.set(t.bytes, data); data += t.bytes.length + (t.bytes.length & 1); } else tiff.set(t.bytes, e + 8);
    });
  };
  write(root, 8); write(exif, exifAt); if (d.lat != null) write(gps, gpsAt);

  const len = tiff.length + 8, head = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  const rest = src[2] === 0xff && src[3] === 0xe0 ? 4 + (src[4] << 8 | src[5]) : 2;     // replace the plain JFIF header
  return new Blob([head, tiff, src.subarray(rest)], { type: 'image/jpeg' });
}
