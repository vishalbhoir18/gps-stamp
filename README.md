# GPS Stamp

An ad-free web app that takes photos and videos and adds a strip below them with a map, address, latitude and longitude, elevation, GPS accuracy, camera direction, weather, date and time. It can also stamp photos and videos you already have.

There is nothing to build and there are no accounts, keys or running costs. The app is a folder of plain files.

## Try it on this computer

1. Open a terminal in this folder.
2. Run `node tools/serve.mjs`
3. Open http://localhost:5173

Phones cannot use that address: browsers only allow the camera and location on `https://` pages. To use the app on a phone, put it online first.

## Put it online (free)

Any static host with https works. Upload everything in this folder; `tools`, `.claude` and this file are not needed online.

**Netlify Drop (quickest):** go to https://app.netlify.com/drop and drag the folder onto the page. You get an https link straight away. Sign up to keep it.

**GitHub Pages:** create a repository, upload the files, then open Settings → Pages, choose "Deploy from a branch", and pick `main` and `/ (root)`.

## Install it on a phone

- **Android (Chrome):** open the link, then menu → Add to Home screen → Install. The app's settings also show an Install button.
- **iPhone (Safari):** open the link, then Share → Add to Home Screen.

## Changing things

| To change | Edit |
| --- | --- |
| Footer and coffee link | `index.html` (`<footer class="foot">`), and `COFFEE` in `js/app.js` for the link shown after saving |
| What a new visitor's stamp shows | `DEFAULTS` in `js/config.js` |
| Stamp colours and layout | `js/strip.js` |
| Map, address or weather provider | `js/config.js`, plus the Content-Security-Policy line in `index.html` |

If you add or rename a file, update the list in `sw.js` too.

## Services it relies on

| Used for | Service | Terms to know about |
| --- | --- | --- |
| Map | OpenFreeMap | Free, no limits. The credit on the map must stay. |
| Address | Photon (komoot) | Free with fair use. Heavy traffic is slowed down. |
| Address backup | BigDataCloud | Free, only for the visitor's own current location. |
| Weather, ground elevation | Open-Meteo | Free for non-commercial use, up to 10,000 requests a day. Tip jars are allowed; **adding ads or subscriptions would need a paid plan**. |

Photos and videos are processed on the visitor's device and are never uploaded. Only coordinates are sent, to the services above.

## Good to know

- Elevation is the ground height at that spot, because the raw GPS altitude phones report can be off by tens of metres. Without internet the raw value is shown as "GPS altitude".
- Stamping an uploaded video takes as long as the video plays, and the page has to stay open.
- Android often removes the location from a photo when it is picked in a browser. The app says so and lets you use your current location or paste coordinates.
- Without internet you still get coordinates, accuracy, date and time. Map, address and weather need a connection.
