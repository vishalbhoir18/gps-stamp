// Device position, compass, and the online lookups that turn coordinates into an address, map and weather.
import { SERVICES } from './config.js';
import { loadMap } from './map.js';

const SKY = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Cloudy', 45: 'Fog', 48: 'Fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Icy drizzle', 57: 'Icy drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Icy rain', 67: 'Icy rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow', 80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Snow showers', 95: 'Thunderstorm', 96: 'Hailstorm', 99: 'Hailstorm' };

export function distance(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180, x = (bLon - aLon) * r * Math.cos((aLat + bLat) / 2 * r), y = (bLat - aLat) * r;
  return Math.hypot(x, y) * 6371000;
}

async function getJson(url, params) {
  const r = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}
const uniq = list => [...new Set(list.filter(Boolean).map(s => String(s).trim()))];

/* ---------- Address ---------- */
async function fromPhoton(lat, lon) {
  const tongue = (navigator.language || 'en').slice(0, 2);
  const json = await getJson(SERVICES.address, { lat, lon, lang: ['en', 'de', 'fr'].includes(tongue) ? tongue : 'default' });
  const f = json.features?.[0]; if (!f) return null;
  const p = f.properties, [fLon, fLat] = f.geometry.coordinates, away = distance(lat, lon, fLat, fLon);
  const isRoad = p.osm_key === 'highway' || p.type === 'street', isPlace = p.osm_key === 'place';
  const street = p.street || (isRoad ? p.name : ''), town = p.city || p.county || p.locality || p.district || (isPlace ? p.name : '');
  const near = p.name && !isRoad && !isPlace && away < 30 ? `Near ${p.name}` : '';
  return {
    title: uniq([town, p.state, p.country]).join(', '),
    address: uniq([near, p.housenumber && street && away < 30 ? `${p.housenumber} ${street}` : street, isPlace ? p.name : '', p.locality, p.district, [town, p.postcode].filter(Boolean).join(' ')]).filter(x => x !== town).join(', '),
  };
}
async function fromBackup(lat, lon) {
  const p = await getJson(SERVICES.addressBackup, { latitude: lat, longitude: lon, localityLanguage: 'en' });
  const town = p.city || p.locality;
  if (!town && !p.countryName) return null;
  return { title: uniq([town, p.principalSubdivision, p.countryName]).join(', '), address: uniq([p.locality !== town && p.locality, p.postcode]).join(', ') };
}

/** live is true only for the device's own current position. */
export async function findAddress(lat, lon, live) {
  try { const a = await fromPhoton(lat, lon); if (a?.title) return a; } catch (e) { console.warn('Address:', e.message); }
  return live ? fromBackup(lat, lon) : null;
}

export async function findWeather(lat, lon) {
  const j = await getJson(SERVICES.weather, { latitude: lat.toFixed(4), longitude: lon.toFixed(4), current: 'temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code' });
  const c = j.current;
  return { elevation: j.elevation ?? null, weather: c && { temperature: c.temperature_2m, humidity: c.relative_humidity_2m, wind: c.wind_speed_10m, text: SKY[c.weather_code] ?? 'Weather' } };
}
export { loadMap };

/* ---------- Compass ---------- */
// Direction the back camera points, from the phone's rotation (W3C device orientation, Z-X-Y angles).
export function cameraHeading(alpha, beta, gamma) {
  const r = Math.PI / 180, [cz, sz, cx, sx, cy, sy] = [Math.cos(alpha * r), Math.sin(alpha * r), Math.cos(beta * r), Math.sin(beta * r), Math.cos(gamma * r), Math.sin(gamma * r)];
  let east = -cz * sy - sz * sx * cy, north = -sz * sy + cz * sx * cy;
  if (Math.hypot(east, north) < 0.35) { east = -sz * cx; north = cz * cx; }   // lying flat: use the top edge
  return (Math.atan2(east, north) / r + 360) % 360;
}

/* ---------- Live position ---------- */
export class Location extends EventTarget {
  state = 'idle'; fix = null; place = null; elevation = null; weather = null; map = null; heading = null; facingFront = false;
  #watch; #address; #sky; #tiles; #compass = null; #compassOn = false;

  #changed() { this.dispatchEvent(new Event('change')); }

  start() {
    if (!('geolocation' in navigator)) { this.state = 'error'; return this.#changed(); }
    if (this.#watch != null) navigator.geolocation.clearWatch(this.#watch);
    if (!this.fix) this.state = 'searching';
    this.#changed();
    this.#watch = navigator.geolocation.watchPosition(p => this.#moved(p), e => {
      if (e.code === 1) { this.state = 'denied'; this.fix = null; }
      else if (!this.fix) this.state = e.code === 2 ? 'error' : 'searching';
      this.#changed();
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  }

  #moved({ coords: c }) {
    this.state = 'ok';
    this.fix = { lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, gpsAltitude: c.altitude };
    this.refresh(); this.#changed();
  }

  /** Looks things up again only after real movement, so the free services are used sparingly. */
  refresh() {
    if (!this.fix) return;
    const { lat, lon, accuracy } = this.fix, now = Date.now();
    const due = (last, metres, seconds) => !last || (now - last.at > (last.failed ? 20 : seconds) * 1000 && (last.failed || distance(last.lat, last.lon, lat, lon) > metres));
    const mark = () => ({ lat, lon, at: now });
    if (due(this.#tiles, 12, 3)) {
      const m = this.#tiles = mark();
      loadMap(lat, lon).then(map => { if (m === this.#tiles) { this.map = map; this.#changed(); } }, e => { m.failed = true; console.warn('Map:', e.message); });
    }
    if (due(this.#address, Math.max(30, Math.min(accuracy * 0.7, 300)), 8)) {
      const m = this.#address = mark();
      findAddress(lat, lon, true).then(a => { if (m !== this.#address) return; if (a) this.place = a; else m.failed = true; this.#changed(); }, e => { m.failed = true; console.warn('Address:', e.message); });
    }
    if (due(this.#sky, 250, 20) || now - this.#sky.at > 15 * 60000) {
      const m = this.#sky = mark();
      findWeather(lat, lon).then(w => { if (m === this.#sky) { this.elevation = w.elevation; this.weather = w.weather; this.#changed(); } }, e => { m.failed = true; console.warn('Weather:', e.message); });
    }
  }

  /** Must be called from a tap the first time: iPhones ask permission for the compass. */
  async startCompass() {
    const E = window.DeviceOrientationEvent;
    if (!E || this.#compassOn) return;
    try { if (E.requestPermission && await E.requestPermission() !== 'granted') return; } catch { return; }
    this.#compassOn = true;
    const turn = e => {
      let h = null;
      if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) h = e.webkitCompassHeading;
      else if (e.absolute && e.alpha != null) h = cameraHeading(e.alpha, e.beta, e.gamma);
      if (h == null) return;
      if (this.facingFront) h += 180;
      const x = Math.cos(h * Math.PI / 180), y = Math.sin(h * Math.PI / 180), v = this.#compass ??= { x, y };
      v.x += (x - v.x) * 0.15; v.y += (y - v.y) * 0.15;
      this.heading = (Math.atan2(v.y, v.x) * 180 / Math.PI + 360) % 360;
    };
    window.addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', turn);
  }

  /** Everything the stamp needs, frozen at this moment. */
  snapshot(note) {
    return { time: new Date(), offset: null, note, ...(this.fix ?? { lat: null, lon: null, accuracy: null, gpsAltitude: null }),
      title: this.place?.title ?? '', address: this.place?.address ?? '', elevation: this.elevation, weather: this.weather, map: this.map, heading: this.heading };
  }
}
