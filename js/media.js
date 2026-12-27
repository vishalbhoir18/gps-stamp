// Camera access, still capture and video recording.
import { planStrip, paintStrip, cover } from './strip.js';

const even = n => Math.max(2, Math.round(n / 2) * 2);
const later = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error('Timed out')), ms))]);

export class Camera {
  facing = 'environment'; stream = null;
  #turn = 0;
  constructor(video) { this.video = video; }

  get live() { return !!this.stream?.getVideoTracks().some(t => t.readyState === 'live'); }
  get track() { return this.stream?.getVideoTracks()[0]; }
  get audio() { return this.stream?.getAudioTracks() ?? []; }
  get size() { return [this.video.videoWidth, this.video.videoHeight]; }
  get front() { const f = this.track?.getSettings?.().facingMode; return f ? f === 'user' : this.facing === 'user'; }

  /** Opens the camera. Returns { sound } telling whether the microphone is available too. */
  async open(mode, quality) {
    this.close();
    const turn = this.#turn, tall = Number(quality) || 720;
    const want = mode === 'video' ? { width: { ideal: tall * 16 / 9 }, height: { ideal: tall }, frameRate: { ideal: 30 } } : { width: { ideal: 1920 }, height: { ideal: 1440 } };
    const video = { facingMode: { ideal: this.facing }, ...want };
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('No camera support'), { name: 'NotSupportedError' });
    let stream, sound = mode === 'video';
    try { stream = await navigator.mediaDevices.getUserMedia({ video, audio: sound }); }
    catch (e) { if (!sound) throw e; sound = false; stream = await navigator.mediaDevices.getUserMedia({ video }); }
    if (turn !== this.#turn) { stream.getTracks().forEach(t => t.stop()); throw Object.assign(new Error('Replaced'), { name: 'AbortError' }); }
    this.stream = stream; this.video.srcObject = stream;
    await this.video.play().catch(() => {});
    if (!this.video.videoWidth) await later(new Promise(ok => this.video.addEventListener('loadedmetadata', ok, { once: true })), 8000);
    return { sound };
  }

  close() { this.#turn++; this.stream?.getTracks().forEach(t => t.stop()); this.stream = null; this.video.srcObject = null; }

  get hasTorch() { return !!this.track?.getCapabilities?.().torch; }
  setTorch(on) { return this.track.applyConstraints({ advanced: [{ torch: on }] }); }

  /** Best still the device offers: a full-resolution photo where supported, otherwise the current video frame. */
  async still() {
    const [vw, vh] = this.size;
    if ('ImageCapture' in window && !this.front) {
      try {
        const blob = await later(new ImageCapture(this.track).takePhoto(), 4000);
        const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        if ((bmp.width > bmp.height) === (vw > vh) && bmp.width >= vw) return bmp;
      } catch (e) { console.info('Full-resolution photo not available:', e.message); }
    }
    return createImageBitmap(this.video);
  }
}

/** Limits a picture to what phones can handle on a canvas; the strip still has to fit below it. */
export function fit(w, h, longest) { const k = Math.min(1, longest / Math.max(w, h)); return [even(w * k), even(h * k)]; }

/* ---------- Recording ---------- */
const TYPES = ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
export const canRecord = () => 'MediaRecorder' in window && 'captureStream' in HTMLCanvasElement.prototype;

/**
 * Records a video element with the strip burnt in below every frame.
 * getData() supplies the stamp contents for the current moment.
 * aspect (width / height) crops the picture to the shape seen on screen; leave it out to keep the whole picture.
 */
export class StampRecorder {
  constructor({ canvas, video, audio, getData, settings, longest, aspect }) {
    Object.assign(this, { canvas, video, getData, settings });
    const ctx = this.ctx = canvas.getContext('2d', { alpha: false });
    const seen = cover(video.videoWidth, video.videoHeight, aspect);
    [this.w, this.h] = fit(seen[2], seen[3], longest);
    this.stripH = planStrip(ctx, this.w, this.h, getData(), settings).height;
    canvas.width = this.w; canvas.height = this.h + this.stripH;
    this.strip = Object.assign(document.createElement('canvas'), { width: this.w, height: this.stripH });
    this.stripCtx = this.strip.getContext('2d', { alpha: false });
    this.frame();

    const stream = this.stream = canvas.captureStream();         // one frame per drawing; a fixed rate would drop some
    audio.forEach(t => stream.addTrack(t));
    const videoBitsPerSecond = Math.min(14e6, Math.max(3e6, canvas.width * canvas.height * 30 * 0.14));
    for (const mimeType of TYPES) {
      if (!MediaRecorder.isTypeSupported(mimeType)) continue;
      try { this.rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond, audioBitsPerSecond: 128000 }); break; } catch { /* try the next format */ }
    }
    this.rec ??= new MediaRecorder(stream);
    this.chunks = []; this.rec.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.done = new Promise((ok, no) => { this.rec.onstop = ok; this.rec.onerror = e => no(e.error ?? new Error('Recording failed')); });
    this.done.catch(() => {});
  }

  frame() {
    const now = performance.now(), data = this.getData(), second = Math.floor(data.time / 1000);
    if (second !== this.second || now - this.painted > 500) {     // the text changes slowly, so it is not laid out for every frame
      paintStrip(this.stripCtx, 0, planStrip(this.stripCtx, this.w, this.h, data, this.settings, this.stripH));
      this.painted = now; this.second = second;
    }
    this.ctx.drawImage(this.video, ...cover(this.video.videoWidth, this.video.videoHeight, this.w / this.h), 0, 0, this.w, this.h);
    this.ctx.drawImage(this.strip, 0, this.h);
  }

  #loop = (now, info) => {
    if (this.stopped) return;
    const t = info ? info.mediaTime : now / 1000;                // 50 and 60 fps sources are thinned out to about 30
    if (!(t - this.last < 0.024 && t >= this.last)) { this.last = t; this.frame(); }
    this.#next();
  };
  #next() { if (this.video.requestVideoFrameCallback) this.video.requestVideoFrameCallback(this.#loop); else requestAnimationFrame(this.#loop); }

  start() { this.began = performance.now(); this.held = 0; this.rec.start(); this.#next(); }
  pause() { if (this.rec.state === 'recording') { this.rec.pause(); this.heldAt = performance.now(); } }
  resume() { if (this.rec.state === 'paused') { this.held += performance.now() - this.heldAt; this.rec.resume(); } }
  get elapsed() { return (this.rec.state === 'paused' ? this.heldAt : performance.now()) - this.began - this.held; }

  async stop() {
    const ms = this.elapsed; this.stopped = true;
    if (this.rec.state !== 'inactive') this.rec.stop();
    await this.done;
    this.stream.getVideoTracks().forEach(t => t.stop());
    const type = (this.rec.mimeType || this.chunks[0]?.type || 'video/webm').split(';')[0];
    let blob = new Blob(this.chunks, { type });
    if (!blob.size) throw new Error('The recording is empty');
    if (type === 'video/webm') blob = await setWebmDuration(blob, ms).catch(() => blob);
    return blob;
  }
}

/** Browsers leave the length out of WebM recordings, which breaks seeking in players. This writes it in. */
export async function setWebmDuration(blob, ms) {
  const n = Math.min(blob.size, 4096), b = new Uint8Array(await blob.slice(0, n).arrayBuffer());
  const find = (sig, from, to) => { for (let i = from; i + sig.length <= to; i++) if (sig.every((x, k) => b[i + k] === x)) return i; return -1; };
  const info = find([0x15, 0x49, 0xa9, 0x66], 0, n); if (info < 0) return blob;
  const at = info + 4, len = Math.clz32(b[at]) - 23; let size = b[at] & (0xff >> len);
  for (let i = 1; i < len; i++) size = size * 256 + b[at + i];
  const body = at + len, end = body + size, el = new Uint8Array(11); if (end > n) return blob;
  el.set([0x44, 0x89, 0x88]); new DataView(el.buffer).setFloat64(3, ms);
  const old = find([0x44, 0x89], body, end);
  const kept = old < 0 ? [b.subarray(body, end)] : [b.subarray(body, old), b.subarray(old + 3 + (b[old + 2] & 0x7f), end)];
  const total = kept.reduce((s, p) => s + p.length, 0) + 11, head = new Uint8Array(12);
  head.set([0x15, 0x49, 0xa9, 0x66, 0x01]); new DataView(head.buffer).setUint32(8, total);
  return new Blob([b.subarray(0, info), head, ...kept, el, blob.slice(end)], { type: blob.type });
}
