import { DEFAULTS } from './config.js';
import { Location, findAddress, findWeather, loadMap } from './location.js';
import { Camera, StampRecorder, canRecord, fit } from './media.js';
import { compose, planStrip, paintStrip } from './strip.js';
import { readMetadata, tagJpeg, validCoords } from './metadata.js';

const $ = id => document.getElementById(id);
const COFFEE = 'https://buymeacoffee.com/vishalbhoir';
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/* ---------- Settings ---------- */
const settings = { ...DEFAULTS };
try { Object.assign(settings, JSON.parse(localStorage.getItem('gps-stamp') || '{}')); } catch { /* start fresh */ }
const saveSettings = () => { try { localStorage.setItem('gps-stamp', JSON.stringify(settings)); } catch { /* private mode */ } };

const place = new Location(), camera = new Camera($('live'));
let mode = 'photo', recorder = null, job = null, busy = false, wakeLock = null, started = false;

/* ---------- Messages ---------- */
let toastTimer;
function toast(text, ms = 3800) {
  const t = $('toast'); t.textContent = text; t.classList.add('on');
  // Dialogs sit above the page, so the message has to live inside the open one.
  (document.querySelector('dialog[open]') ?? document.body).append(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}
async function stayAwake(on) {
  try { if (on) wakeLock ??= await navigator.wakeLock?.request('screen'); else { await wakeLock?.release(); wakeLock = null; } } catch { wakeLock = null; }
}

/* ---------- Live strip and screen layout ---------- */
function sourceSize() {
  if (camera.live && camera.size[0]) return camera.size;
  return innerWidth > innerHeight ? [1600, 1200] : [1200, 1600];
}
function layoutStage() {
  const stage = $('stage'), [w, h] = sourceSize(), strip = $('strip');
  const plan = planStrip(strip.getContext('2d'), w, h, place.snapshot(settings.note), settings);
  if (!$('welcome').hidden) {                                    // no picture yet: use the whole space for the greeting
    const cw = Math.min(stage.clientWidth, 560), sh = Math.round(plan.height * cw / w);
    $('frame').style.width = `${cw}px`; $('finder').style.height = `${Math.min(stage.clientHeight - sh, 640)}px`;
    return drawStrip(strip, cw, w, h);
  }
  const k = Math.min(stage.clientWidth / w, stage.clientHeight / (h + plan.height));
  const shown = Math.floor(w * k);
  $('frame').style.width = `${shown}px`;
  $('finder').style.height = `${Math.round(h * k)}px`;
  drawStrip(strip, shown, w, h);
}
function drawStrip(canvas, shown, w, h, data = place.snapshot(settings.note)) {
  const cw = Math.max(2, Math.round(shown * Math.min(devicePixelRatio || 1, 3))), ch = cw * h / w, ctx = canvas.getContext('2d');
  const plan = planStrip(ctx, cw, ch, data, settings);
  if (canvas.width !== cw || canvas.height !== plan.height) { canvas.width = cw; canvas.height = plan.height; }
  paintStrip(ctx, 0, plan);
}
function drawSample() {
  const c = $('sample'), shown = c.parentElement.clientWidth - 20;
  if (shown > 0) drawStrip(c, shown, 1200, 1600);
}
function tick() {
  if (document.hidden) return;
  if ($('settings').open) drawSample();
  if (!$('review').open) layoutStage();
}
setInterval(tick, 500);
new ResizeObserver(layoutStage).observe($('stage'));

const CHIP = { idle: 'Location off', searching: 'Finding you…', denied: 'Location blocked', error: 'No location' };
place.addEventListener('change', () => {
  const chip = $('gpsChip'); chip.dataset.state = place.state;
  $('gpsText').textContent = place.state === 'ok' ? `GPS ±${Math.max(1, Math.round(place.fix.accuracy))} m` : CHIP[place.state];
  tick();
});
$('gpsChip').onclick = () => {
  if (place.state === 'denied') toast('Location is blocked. Allow it for this site in your browser settings, then tap here again.', 6000);
  else if (place.state === 'ok') toast(place.fix.accuracy > 50 ? `Location is good to ${Math.round(place.fix.accuracy)} m. Step outdoors for a better fix.` : 'Location is up to date.');
  else if (place.state === 'searching') toast('Still finding your location. It is faster outdoors.');
  place.start();
};

/* ---------- Camera ---------- */
const CAMERA_ERRORS = {
  NotAllowedError: 'The camera is blocked. Allow it for this site in your browser settings, then try again.',
  NotFoundError: 'No camera was found on this device. You can still stamp a photo or video you already have.',
  NotReadableError: 'Another app is using the camera. Close it, then try again.',
  NotSupportedError: 'This page cannot use the camera. Open it over https:// in an up-to-date browser.',
};
async function openCamera() {
  try {
    const { sound } = await camera.open(mode, settings.quality);
    started = true;
    $('welcome').hidden = true; $('shutter').disabled = $('flip').disabled = false;
    $('finder').classList.toggle('mirror', camera.front); place.facingFront = camera.front;
    $('torch').hidden = !camera.hasTorch; $('torch').setAttribute('aria-pressed', 'false');
    if (mode === 'video' && !sound) toast('No microphone access, so videos will have no sound.');
  } catch (e) {
    if (e.name === 'AbortError') return;
    console.warn('Camera:', e.name, e.message);
    camera.close(); $('welcome').hidden = false; $('shutter').disabled = $('flip').disabled = true; $('torch').hidden = true;
    $('welcomeText').textContent = CAMERA_ERRORS[e.name] ?? `The camera did not start (${e.message}). Try again.`;
  }
  layoutStage();
}
function begin() { place.startCompass(); if (place.state !== 'ok') place.start(); return openCamera(); }
$('startCamera').onclick = begin;
$('flip').onclick = () => { camera.facing = camera.facing === 'user' ? 'environment' : 'user'; openCamera(); };
$('torch').onclick = async () => {
  const on = $('torch').getAttribute('aria-pressed') !== 'true';
  try { await camera.setTorch(on); $('torch').setAttribute('aria-pressed', on); } catch { toast('The light could not be switched on.'); }
};

function setMode(next) {
  if (next === mode || recorder) return;
  if (next === 'video' && !canRecord()) return toast('This browser cannot record video. Try Chrome or Safari.');
  mode = next;
  document.querySelectorAll('.modes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode));
  $('app').classList.toggle('video-mode', mode === 'video');
  $('shutter').setAttribute('aria-label', mode === 'video' ? 'Start recording' : 'Take photo');
  if (camera.live) openCamera();
}
document.querySelectorAll('.modes button').forEach(b => { b.onclick = () => setMode(b.dataset.mode); });

$('shutter').onclick = async () => {
  if (busy || !camera.live) return;
  busy = true;
  try { if (mode === 'photo') await takePhoto(); else if (recorder) await stopVideo(); else await startVideo(); }
  catch (e) { console.error(e); toast(`That did not work: ${e.message}. Try again.`); endRecordingUi(); }
  finally { busy = false; }
};

async function takePhoto() {
  if (!place.fix) toast('No location yet, so this photo is stamped with date and time only.');
  const data = place.snapshot(settings.note);
  const blink = $('blink'); blink.classList.remove('go'); void blink.offsetWidth; blink.classList.add('go'); navigator.vibrate?.(25);
  const still = await camera.still();
  const next = { kind: 'photo', upload: false, source: still, size: fit(still.width, still.height, 4000), data };
  if (data.lat != null) enrich(next, true);
  if (settings.autosave) { await next.filling; await ready(next); download(next); still.close?.(); toast('Photo saved to your downloads.'); }
  else openReview(next);
}

let recTimer;
async function startVideo() {
  if (!place.fix) toast('No location yet. It will appear in the video once found.');
  recorder = new StampRecorder({
    canvas: $('mixer'), video: $('live'), audio: camera.audio, settings: { ...settings }, longest: 1920, getData: () => place.snapshot(settings.note),
  });
  recorder.data = place.snapshot(settings.note);
  recorder.start(); stayAwake(true); navigator.vibrate?.(25);
  $('app').classList.add('recording'); $('recBadge').hidden = false; $('torch').hidden = true;
  $('shutter').setAttribute('aria-label', 'Stop recording');
  const show = () => { $('recTime').textContent = clock(recorder?.elapsed / 1000 || 0); }; show(); recTimer = setInterval(show, 250);
}
function endRecordingUi() {
  clearInterval(recTimer); recorder = null; stayAwake(false);
  $('app').classList.remove('recording'); $('recBadge').hidden = true; $('torch').hidden = !camera.hasTorch;
  $('shutter').setAttribute('aria-label', mode === 'video' ? 'Start recording' : 'Take photo');
}
async function stopVideo() {
  const r = recorder;
  try {
    const blob = await r.stop();
    const next = { kind: 'video', upload: false, data: r.data, blob };
    if (settings.autosave) { download(next); toast('Video saved to your downloads.'); } else openReview(next);
  } finally { endRecordingUi(); }
}
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* ---------- Uploads ---------- */
$('upload').onclick = $('welcomeUpload').onclick = () => { $('file').value = ''; $('file').click(); };
$('file').onchange = () => { const f = $('file').files[0]; if (f) importFile(f); };
$('app').addEventListener('dragover', e => e.preventDefault());
$('app').addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && !recorder) importFile(f); });

async function importFile(file) {
  const kind = file.type.startsWith('video/') ? 'video' : 'photo';
  if (kind === 'video' && !canRecord()) return toast('This browser cannot stamp videos. Try Chrome or Safari.');
  const meta = await readMetadata(file);
  const data = { time: meta.time ?? new Date(file.lastModified), offset: meta.offset ?? null, noZone: !!meta.noZone, note: settings.note, lat: meta.lat ?? null, lon: meta.lon ?? null,
    accuracy: null, gpsAltitude: meta.altitude ?? null, elevation: null, heading: meta.heading ?? null, weather: null, map: null, title: '', address: '' };
  const next = { kind, upload: true, data, from: meta.lat != null ? 'file' : 'none' };
  try {
    if (kind === 'photo') { next.source = await createImageBitmap(file, { imageOrientation: 'from-image' }); next.size = fit(next.source.width, next.source.height, 4000); }
    else { next.source = await loadVideo(file); next.size = fit(next.source.videoWidth, next.source.videoHeight, 1920); }
  } catch (e) {
    console.warn('Open file:', e);
    return toast(`This browser cannot open ${file.name}. Try a ${kind === 'photo' ? 'JPG or PNG photo' : 'MP4 video'}.`, 6000);
  }
  openReview(next);
  if (data.lat != null) enrich(next, false);
}
function loadVideo(file) {
  return new Promise((ok, no) => {
    const v = Object.assign(document.createElement('video'), { playsInline: true, preload: 'auto', muted: true, src: URL.createObjectURL(file) });
    v.onerror = () => no(new Error('Unsupported video'));
    v.onloadeddata = () => (v.videoWidth ? ok(v) : no(new Error('No picture in this file')));
    v.load();
  });
}

/** Fills in address, map, elevation and weather for a picture whose coordinates are known. */
function enrich(j, live) {
  const d = j.data, { lat, lon } = d, same = () => j.data.lat === lat && j.data.lon === lon;
  const put = change => { if (same() && change) { Object.assign(j.data, change); if (job === j) refreshReview(); } };
  const quiet = p => p.catch(e => console.warn('Lookup:', e.message));
  const jobs = [];
  if (!d.map) jobs.push(quiet(loadMap(lat, lon).then(map => put({ map }))));
  if (!d.title && !d.address) jobs.push(quiet(findAddress(lat, lon, live).then(put)));
  if (d.elevation == null) jobs.push(quiet(findWeather(lat, lon).then(w => put({ elevation: w.elevation, weather: Math.abs(Date.now() - d.time) < 36e5 ? w.weather : null }))));
  j.filling = Promise.race([Promise.all(jobs), new Promise(ok => setTimeout(ok, 6000))]);
}

/* ---------- Review ---------- */
function openReview(j) {
  job = j; const noun = j.kind;
  $('reviewTitle').textContent = j.upload ? `Stamp your ${noun}` : `Your ${noun}`;
  $('details').classList.toggle('upload', j.upload);
  $('details').hidden = j.kind === 'video' && !j.upload;
  $('fNote').value = j.data.note;
  $('thanks').hidden = $('progress').hidden = true;
  if (j.kind === 'video') camera.close();
  if (j.upload) fillDetails();
  showResult();
  if (!$('review').open) $('review').showModal();
  document.querySelector('.review-body').scrollTop = 0;
  refreshReview();
}
function showResult() {
  const finished = job.kind === 'video' && !!job.blob, v = $('resultVideo');
  $('resultCanvas').hidden = finished; v.hidden = !finished;
  if (finished) { if (!job.url) { job.url = URL.createObjectURL(job.blob); v.src = job.url; } }
  const draft = job.kind === 'video' && !job.blob;
  $('stampVideo').hidden = !draft || !!job.working; $('cancelStamp').hidden = !job.working;
  $('save').hidden = draft; $('share').hidden = draft || !canShare();
  if (draft) $('stampVideo').textContent = `Stamp this video (${clock(job.source.duration)})`;
}
function canShare() {
  try { return !!navigator.canShare?.({ files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] }); } catch { return false; }
}

let renderTimer;
function refreshReview() {
  const j = job; if (!j || j.working) return;
  if (j.upload) fillDetails(document.activeElement);
  if (j.kind === 'video') {
    if (!j.blob) compose($('resultCanvas'), j.source, ...j.size, j.data, settings);
    return;
  }
  const k = Math.min(1, 1400 / Math.max(...j.size));
  compose($('resultCanvas'), j.source, Math.round(j.size[0] * k), Math.round(j.size[1] * k), j.data, settings);
  // The full-size file is prepared ahead of time so that Save and Share react at once.
  j.blob = null; j.rendering = null; clearTimeout(renderTimer); renderTimer = setTimeout(() => { if (job === j) render(j).catch(e => console.warn('Render:', e.message)); }, 350);
}
function render(j) {
  if (j.rendering) return j.rendering;
  const run = j.rendering = (async () => {
    const c = document.createElement('canvas');
    compose(c, j.source, ...j.size, j.data, settings);
    const jpeg = await new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('The photo is too large for this device'))), 'image/jpeg', 0.92));
    c.width = c.height = 0;
    const blob = await tagJpeg(jpeg, j.data);
    if (j.rendering === run) j.blob = blob;                      // skip if the stamp was edited meanwhile
  })();
  run.catch(() => { if (j.rendering === run) j.rendering = null; });
  return run;
}
/** Waits until the file on hand matches what is on screen. */
async function ready(j) { if (j.kind === 'photo') while (!j.blob) await render(j); }

/* Details form, for uploaded files */
const SOURCES = {
  file: ['good', () => `The location was read from the ${job.kind}.`],
  none: ['', () => `This ${job.kind} has no location saved in it. Phones often remove it for privacy. Add one below.`],
  here: ['good', () => 'Using your current location.'],
  typed: ['good', () => 'Using the location you entered.'],
};
function fillDetails(skip) {
  const d = job.data, set = (id, value) => { if ($(id) !== skip) $(id).value = value; };
  const [tone, text] = SOURCES[job.from]; $('sourceText').className = `source ${tone}`; $('sourceText').textContent = text();
  set('fCoords', d.lat != null ? `${d.lat.toFixed(6)}, ${d.lon.toFixed(6)}` : '');
  set('fTime', new Date(d.time.getTime() + (d.offset ?? -d.time.getTimezoneOffset()) * 60000).toISOString().slice(0, 19));
  set('fTitle', d.title); set('fAddress', d.address);
}
function moveTo(lat, lon, from, extra = {}) {
  Object.assign(job.data, { lat, lon, map: null, title: '', address: '', elevation: null, weather: null, heading: null, gpsAltitude: null, accuracy: null, ...extra });
  job.from = from; if (lat != null) enrich(job, from === 'here'); refreshReview();
}
export function parseCoords(text) {
  const t = text.trim(), dms = [...t.matchAll(/(\d+(?:\.\d+)?)\s*°\s*(?:(\d+(?:\.\d+)?)\s*['′’]\s*)?(?:(\d+(?:\.\d+)?)\s*["″”]\s*)?([NSEW])/gi)];
  let pair;
  if (dms.length === 2) pair = dms.map(m => (+m[1] + (+m[2] || 0) / 60 + (+m[3] || 0) / 3600) * (/[SW]/i.test(m[4]) ? -1 : 1));
  else { const m = /^\(?\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*\)?$/.exec(t); if (m) pair = [+m[1], +m[2]]; }
  return pair && validCoords(...pair) ? pair : null;
}
$('fCoords').onchange = () => {
  const text = $('fCoords').value, c = parseCoords(text), bad = !!text.trim() && !c;
  $('fCoords').setAttribute('aria-invalid', bad);
  $('coordsHelp').textContent = bad ? 'Enter latitude, then longitude, like 18.520430, 73.856744' : 'You can paste this from Google Maps.';
  if (c) moveTo(...c, 'typed'); else if (!text.trim()) moveTo(null, null, 'none');
};
$('useHere').onclick = async () => {
  if (!place.fix) {
    place.start(); toast('Finding your location…', 15000);
    const ok = await new Promise(done => {
      const check = () => { if (place.fix || ['denied', 'error'].includes(place.state)) { place.removeEventListener('change', check); done(!!place.fix); } };
      place.addEventListener('change', check); setTimeout(() => done(!!place.fix), 20000);
    });
    if (!ok) return toast(place.state === 'denied' ? 'Location is blocked. Allow it for this site in your browser settings.' : 'Your location could not be found. Enter it by hand instead.', 6000);
    $('toast').classList.remove('on');
  }
  if (job?.upload) moveTo(place.fix.lat, place.fix.lon, 'here', { accuracy: place.fix.accuracy });
};
$('fTime').onchange = () => {
  const m = /^(\d+)-(\d+)-(\d+)T(\d+):(\d+)(?::(\d+))?/.exec($('fTime').value); if (!m) return;
  const p = m.slice(1).map(n => +n || 0); p[1]--;
  job.data.time = job.data.offset == null ? new Date(...p) : new Date(Date.UTC(...p) - job.data.offset * 60000);
  if (Math.abs(Date.now() - job.data.time) > 36e5) job.data.weather = null;
  refreshReview();
};
for (const [id, key] of [['fTitle', 'title'], ['fAddress', 'address'], ['fNote', 'note']]) $(id).oninput = () => { job.data[key] = $(id).value; refreshReview(); };
$('details').onsubmit = e => e.preventDefault();

/* Stamping an uploaded video: it is played through once and recorded with the strip */
$('stampVideo').onclick = async () => {
  const j = job, v = j.source, canvas = $('resultCanvas'); let audio, r;
  j.working = true; j.cancelled = false; showResult();
  for (const el of $('details').elements) el.disabled = true;
  $('progress').hidden = false; $('progressBar').style.transform = 'scaleX(0)'; stayAwake(true);
  $('progressText').textContent = 'Stamping. Keep this page open; it takes as long as the video plays.';
  const hold = () => { if (document.hidden) { v.pause(); r?.pause(); } else { r?.resume(); v.play(); stayAwake(true); } };
  try {
    v.muted = false; v.volume = 1;
    if (!j.sound) { const ac = new AudioContext(), out = ac.createMediaStreamDestination(); ac.createMediaElementSource(v).connect(out); j.sound = { ac, out }; }
    await j.sound.ac.resume();
    audio = j.sound.out.stream.getAudioTracks().map(t => t.clone());
    if (v.currentTime > 0) { v.currentTime = 0; await new Promise(ok => v.addEventListener('seeked', ok, { once: true })); }
    r = new StampRecorder({ canvas, video: v, audio, settings: { ...settings }, longest: 1920, getData: () => ({ ...j.data, time: new Date(j.data.time.getTime() + v.currentTime * 1000) }) });
    const ended = new Promise((ok, no) => { v.onended = ok; j.cancel = () => { j.cancelled = true; ok(); }; r.done.catch(no); });
    v.ontimeupdate = () => { const f = v.duration ? v.currentTime / v.duration : 0; $('progressBar').style.transform = `scaleX(${f})`; };
    document.addEventListener('visibilitychange', hold);
    r.start(); await v.play(); await ended;
    v.pause(); if (!j.cancelled) r.frame();
    const blob = await r.stop();
    if (!j.cancelled) { j.blob = blob; $('details').hidden = true; $('reviewTitle').textContent = 'Your video'; }
  } catch (e) { console.error(e); toast(`The video could not be stamped: ${e.message}`, 6000); }
  finally {
    document.removeEventListener('visibilitychange', hold); audio?.forEach(t => t.stop()); stayAwake(false);
    j.working = false; $('progress').hidden = true; for (const el of $('details').elements) el.disabled = false;
    if (job === j) { showResult(); refreshReview(); }
  }
};
$('cancelStamp').onclick = () => job?.cancel?.();

/* Saving */
function fileName(j) {
  const d = new Date(j.data.time.getTime() + (j.data.offset ?? -j.data.time.getTimezoneOffset()) * 60000).toISOString();
  const ext = j.kind === 'photo' ? 'jpg' : j.blob.type.includes('mp4') ? 'mp4' : 'webm';
  return `GPS_${d.slice(0, 10).replace(/-/g, '')}_${d.slice(11, 19).replace(/:/g, '')}.${ext}`;
}
function download(j) {
  const url = URL.createObjectURL(j.blob), a = Object.assign(document.createElement('a'), { href: url, download: fileName(j) });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  j.saved = true;
}
function thank(text) {
  const link = Object.assign(document.createElement('a'), { href: COFFEE, target: '_blank', rel: 'noopener', textContent: 'buy me a coffee' });
  $('thanks').replaceChildren(`${text} Useful? You can `, link, '.'); $('thanks').hidden = false;
}
$('save').onclick = async () => {
  const j = job;
  try { await ready(j); download(j); thank(IOS ? 'Saved to Files. To put it in Photos, use Share.' : 'Saved to your downloads.'); }
  catch (e) { toast(`Not saved: ${e.message}`); }
};
$('share').onclick = async () => {
  const j = job;
  try {
    await ready(j);
    await navigator.share({ files: [new File([j.blob], fileName(j), { type: j.blob.type })] });
    j.saved = true; thank('Shared.');
  } catch (e) { if (e.name !== 'AbortError') toast('Sharing did not work here. Use Save instead.'); }
};

function closeReview() {
  const j = job;
  if (j) {
    if (j.working) return toast('Cancel the stamping first.');
    if (!j.upload && !j.saved && !confirm(`Close without saving this ${j.kind}?`)) return;
    $('resultVideo').removeAttribute('src'); $('resultVideo').load();
    if (j.url) URL.revokeObjectURL(j.url);
    if (j.source instanceof HTMLVideoElement) { URL.revokeObjectURL(j.source.src); j.source.removeAttribute('src'); j.source.load(); j.sound?.ac.close(); } else j.source?.close?.();
  }
  clearTimeout(renderTimer); job = null; $('review').close();
  if (started && !camera.live) openCamera(); else layoutStage();
}
$('closeReview').onclick = closeReview;
$('review').addEventListener('cancel', e => { e.preventDefault(); closeReview(); });

/* ---------- Settings sheet ---------- */
const form = $('settingsForm');
function fillSettings() {
  for (const el of form.elements) { if (!el.name) continue; if (el.type === 'checkbox') el.checked = !!settings[el.name]; else if (el.type === 'radio') el.checked = settings[el.name] === el.value; else el.value = settings[el.name]; }
}
form.oninput = e => {
  const el = e.target; if (!el.name) return;
  settings[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  saveSettings(); drawSample(); layoutStage();
  if (el.name === 'quality' && mode === 'video' && camera.live) openCamera();
};
form.onsubmit = e => e.preventDefault();
const openSettings = () => { if (recorder) return; fillSettings(); $('settings').showModal(); drawSample(); };
$('openSettings').onclick = $('stripButton').onclick = openSettings;
$('closeSettings').onclick = () => $('settings').close();
$('settings').onclick = e => { if (e.target === $('settings')) $('settings').close(); };

/* ---------- App life cycle ---------- */
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) {
    if (recorder && !busy) { busy = true; try { await stopVideo(); } catch (e) { console.error(e); endRecordingUi(); } finally { busy = false; } }
    camera.close();                                              // frees the camera and saves battery
  } else if (started && !job && !camera.live) openCamera();
});

let installer;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; $('install').hidden = false; });
$('install').onclick = async () => { installer?.prompt(); await installer?.userChoice; installer = null; $('install').hidden = true; };

if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline support:', e.message));

layoutStage();
// Returning visitors who already allowed the camera go straight to it.
(async () => {
  try {
    const [cam, geo] = await Promise.all(['camera', 'geolocation'].map(name => navigator.permissions.query({ name })));
    if (geo.state === 'granted') place.start();
    if (cam.state === 'granted' && geo.state === 'granted') begin();
  } catch { /* the browser does not report permissions; the Start button is there */ }
})();
