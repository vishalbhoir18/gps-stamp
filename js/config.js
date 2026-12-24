// Online services used by the app. All are free, need no key, and allow a donation-supported site.
// To switch a provider, change it here (and in the Content-Security-Policy line of index.html).
export const SERVICES = {
  mapTileJson: 'https://tiles.openfreemap.org/planet',
  address: 'https://photon.komoot.io/reverse',
  addressBackup: 'https://api.bigdatacloud.net/data/reverse-geocode-client', // live device location only
  weather: 'https://api.open-meteo.com/v1/forecast',
};

export const MAP_CREDIT = '© OpenMapTiles © OpenStreetMap';

export const DEFAULTS = {
  note: '',
  map: true, address: true, coords: true, datetime: true,
  elevation: true, accuracy: true, heading: true, weather: true,
  theme: 'dark', size: 'm', coordFormat: 'decimal', dateFormat: 'long', clock: '12',
  quality: '720', autosave: false,
};
