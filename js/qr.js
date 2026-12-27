// Small QR code generator: text up to 106 bytes, error correction level M (versions 1 to 6).
const VERSIONS = [null, [16, 10, 1], [28, 16, 1], [44, 26, 1], [64, 18, 2], [86, 24, 2], [108, 16, 4]]; // data bytes, check bytes per block, blocks

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x << 1 ^ (x & 128 ? 0x11d : 0); }
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function checkBytes(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) gen = [...gen, 0].map((g, k) => g ^ (k ? times(gen[k - 1], EXP[i]) : 0));
  const rest = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) for (let k = 1; k <= n; k++) rest[i + k] ^= times(gen[k], f); }
  return rest.slice(data.length);
}

const MASKS = [(r, c) => (r + c) % 2, r => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => ((r >> 1) + (c / 3 | 0)) % 2,
  (r, c) => r * c % 2 + r * c % 3, (r, c) => (r * c % 2 + r * c % 3) % 2, (r, c) => ((r + c) % 2 + r * c % 3) % 2];

function penalty(m) {
  const n = m.length; let score = 0, dark = 0;
  for (const get of [(a, b) => m[a][b], (a, b) => m[b][a]]) {
    for (let a = 0; a < n; a++) {
      let line = ''; for (let b = 0; b < n; b++) line += get(a, b);
      for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
      for (let b = 0; b + 11 <= n; b++) if (/^(10111010000|00001011101)/.test(line.slice(b, b + 11))) score += 40;
    }
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    dark += m[r][c];
    if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) score += 3;
  }
  return score + Math.floor(Math.abs(dark * 20 / (n * n) - 10)) * 10;
}

/** Returns the code as rows of 0 (light) and 1 (dark), without the white border. */
export function qrMatrix(text) {
  const bytes = new TextEncoder().encode(text), v = VERSIONS.findIndex(x => x && x[0] - 2 >= bytes.length);
  if (v < 0) throw new Error('Too long for a QR code');
  const [room, checks, blocks] = VERSIONS[v], n = 17 + 4 * v;

  let bits = '0100' + [bytes.length, ...bytes].map(b => b.toString(2).padStart(8, '0')).join('') + '0000';
  bits = bits.slice(0, room * 8); bits += '0'.repeat(-bits.length & 7);
  const data = bits.match(/.{8}/g).map(b => parseInt(b, 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);
  const size = room / blocks, parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size)), ecc = parts.map(p => checkBytes(p, checks));
  const mixed = [parts, ecc].flatMap(set => set[0].flatMap((_, i) => set.map(p => p[i])));
  const stream = mixed.map(b => b.toString(2).padStart(8, '0')).join('');

  // Fixed patterns; cells that stay null hold data
  const m = Array.from({ length: n }, () => new Array(n).fill(null));
  const ring = (r, c, reach, dark) => { for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) if (m[r + y]?.[c + x] !== undefined) m[r + y][c + x] = dark(Math.max(Math.abs(x), Math.abs(y))) ? 1 : 0; };
  for (const [r, c] of [[3, 3], [3, n - 4], [n - 4, 3]]) ring(r, c, 4, d => d !== 2 && d !== 4);
  if (v > 1) ring(n - 7, n - 7, 2, d => d !== 1);
  for (let i = 8; i < n - 8; i++) m[6][i] = m[i][6] = 1 - i % 2;
  const format = (grid, mask) => {
    let rem = mask; for (let i = 0; i < 10; i++) rem = rem << 1 ^ (rem >> 9) * 0x537;       // level M is 00
    const f = (mask << 10 | rem) ^ 0x5412, bit = i => f >> i & 1;
    for (let i = 0; i < 15; i++) {
      grid[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = bit(i);
      grid[8][i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i] = bit(i);
    }
    grid[n - 8][8] = 1;
  };
  format(m, 0);

  const cells = [];
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let i = 0; i < n; i++) for (const c of [right, right - 1]) { const r = up ? n - 1 - i : i; if (m[r][c] === null) cells.push([r, c]); }
  }
  let best, low = Infinity;
  MASKS.forEach((flip, k) => {
    const grid = m.map(row => row.slice());
    cells.forEach(([r, c], i) => { grid[r][c] = (stream[i] === '1' ? 1 : 0) ^ (flip(r, c) === 0 ? 1 : 0); });
    format(grid, k);
    const p = penalty(grid); if (p < low) { low = p; best = grid; }
  });
  return best;
}

/** The code as a picture (data URL) with the white border scanners need. */
export function qrImage(text, scale = 10) {
  const m = qrMatrix(text), n = m.length + 8, canvas = Object.assign(document.createElement('canvas'), { width: n * scale, height: n * scale }), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = '#000';
  m.forEach((row, r) => row.forEach((dark, c) => { if (dark) ctx.fillRect((c + 4) * scale, (r + 4) * scale, scale, scale); }));
  return canvas.toDataURL('image/png');
}
