# Trace

Trace is a hiking map and personal track library for **web and Android**. It combines maps from the French [Géoplateforme](https://www.ign.fr/geoplateforme) with route drawing, GeoJSON/GPX import and export, elevation profiles, offline maps, and optional server synchronization.

The web client uses React and MapLibre GL JS. Android packages the same client with Capacitor. A small Node.js and SQLite server provides accounts, saved hikes, synchronization, and read-only magic links.

## Features

### Maps and route planning

- IGN base maps: Plan IGN, Plan IGN HD, Scan Régional, relief, and satellite imagery.
- Independent overlays for roads, hydrography, train stations (Gares), and French GR walking routes.
- Place search using the [Géoplateforme geocoding service](https://data.geopf.fr/geocodage/openapi).
- Pedestrian route calculation between drawing waypoints, with undo/redo.
- A 2D map by default, with optional 3D terrain from [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), tilt, and adjustable elevation exaggeration.
- Touch-friendly pan, zoom, and rotation controls for phones, tablets, and desktops.

### Tracks and elevation

- Import multiple [GeoJSON](https://geojson.org/) or [GPX](https://www.topografix.com/GPX/1/1/) files by file picker or drag-and-drop.
- Draw new tracks or edit imported tracks on the map.
- Inspect distance, elevation, cumulative ascent/descent, and the position corresponding to each profile point.
- Rename tracks, choose colors, reorder them, and organize them into folders.
- Export tracks as GeoJSON or GPX, including elevation data when available.
- Show your current position and its approximate accuracy when location permission is granted. Browser geolocation requires HTTPS or localhost.

### Offline maps and synchronization

- Download Plan IGN regions for offline use, with storage estimates, progress reporting, and resumable downloads.
- Rename, delete, and outline downloaded regions.
- Use saved tiles before network tiles when available. Search, routing, other map layers, and terrain still require their respective online services.
- Optionally synchronize hikes and non-empty folders between a device and your own server.
- Review synchronization conflicts instead of silently overwriting different versions.

Offline availability depends on browser or Android WebView storage limits. Downloads can be resumed after an interruption.

### Accounts and magic links

- Administrator-provisioned accounts; there is no public registration.
- Argon2id password hashes and random session tokens. Web sessions use HttpOnly cookies; Android uses bearer tokens.
- A personal library of folders, hikes, colors, ordering, and last map view.
- Read-only magic links for sharing one hike, several hikes, or a folder; recipients do not need an account.
- Copy/Open controls that continue to work after reloading the authenticated library.

A magic link is a **reusable bearer credential**: anyone who has it can open the shared view. Deleting the link revokes new openings. See [Security notes](#security-notes) before sharing one.

## Technology

| Part | Technology |
| --- | --- |
| Web client | [React](https://react.dev/), [Vite](https://vite.dev/), [MapLibre GL JS](https://maplibre.org/) |
| Android | [Capacitor](https://capacitorjs.com/), [Android Studio](https://developer.android.com/studio), [Gradle](https://gradle.org/) |
| Server | [Node.js](https://nodejs.org/), [SQLite](https://www.sqlite.org/) |
| Authentication | [Argon2id](https://www.rfc-editor.org/rfc/rfc9106.html), random session tokens stored as hashes |
| Maps and routing | [IGN Géoplateforme](https://www.ign.fr/geoplateforme) |
| GR overlay | Bundled [magOSM](https://magosm.magellium.com/)/[OpenStreetMap](https://www.openstreetmap.org/) extract |
| 3D terrain | [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), [Terrarium encoding](https://github.com/tilezen/joerd/blob/master/docs/formats.md#terrarium) |

## Project layout

```text
├── android/             Capacitor Android application
│   └── project/         Android Studio/Gradle project
├── web/
│   ├── public/          Static assets and map previews
│   ├── server/          Node API, authentication, SQLite, magic links
│   └── src/             React UI, maps, tracks, offline storage, sync
├── LICENSE
└── README.md
```

## Web quick start

### Prerequisites

- [Node.js](https://nodejs.org/) **22.13 or newer**
- [npm](https://docs.npmjs.com/)

### Start the development server

```bash
cd web
npm install
npm run dev
```

Open <http://localhost:5173>. The map works without an account. Vite also exposes the authentication and library API during development.

### Create an account

Accounts are created interactively from the `web/` directory:

```bash
npm run create-user
```

The command masks password entry. By default it creates:

- `data/auth.sqlite` for users, sessions, folders, hikes, and magic links.
- `data/auth.sqlite.key` for magic-link token encryption, generated with mode `0600` when needed.

Both paths are ignored by Git. Back up the database and the magic-link key **separately**. Set `DATABASE_PATH` to use another database location.

### Tests and production build

```bash
cd web
npm test
npm run build
```

To start the built application, configure the production environment and run `npm start` from `web/`:

```bash
NODE_ENV=production \
APP_ORIGIN=https://maps.example.com \
DATABASE_PATH=/path/outside/the/repo/auth.sqlite \
MAGIC_LINK_KEY_FILE=/path/outside/the/repo/magic-link.key \
npm start
```

The server listens on `127.0.0.1:3000` by default and expects HTTPS to be provided by a trusted reverse proxy. `APP_ORIGIN` must be the exact public HTTPS origin. Production requires `MAGIC_LINK_KEY_FILE` pointing to an existing key file readable by the server user, or `MAGIC_LINK_ENCRYPTION_KEY` containing the base64url-encoded 32-byte key itself. The server does not generate production keys automatically.

Set `TRUST_PROXY=1` only when the reverse proxy overwrites `X-Forwarded-For` with the verified client address.

## Android

### Prerequisites

- [JDK 21](https://openjdk.org/projects/jdk/21/)
- [Android SDK](https://developer.android.com/studio)
- `android/project/local.properties` containing `sdk.dir=/path/to/Android/Sdk`

### Build the debug APK

```bash
cd web
npm install
cd ../android
npm install
VITE_API_BASE=https://maps.example.com \
JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 \
npm run apk
```

The `JAVA_HOME` value above is a Debian/Ubuntu example; adapt it to your JDK 21 installation. The APK is written to:

```text
android/project/app/build/outputs/apk/debug/app-debug.apk
```

Useful subsequent commands from `android/` are:

```bash
npm run sync   # Rebuild the web client and sync it into the Android project
npm run open   # Open the project in Android Studio
```

### Release APKs

`npm run apk` builds a debug APK. For distribution, run `./gradlew assembleRelease` from `android/project` with JDK 21, then zipalign and sign the APK with [apksigner](https://developer.android.com/tools/apksigner) and your own release keystore. Keep the keystore and its passwords outside the repository and back them up securely; future updates must use the same signing key.

A release APK signed with a different key cannot replace a debug installation. Back up your data and uninstall the debug app before installing a differently signed release.

Set the server address in the app's **Paramètres** panel to sign in and synchronize. The Android app requires HTTPS server addresses and HTTPS magic links; local HTTP development is available through the web app. Magic links use Android's `/share/` intent filter; on Android 12 and later, enable **Open supported links** for Trace in system settings if links do not open directly in the app.

## Security notes

- Android cloud backup is disabled, and data-extraction rules exclude Trace data from device-to-device and supported cross-platform transfers. Use account sync or GPX/GeoJSON export for backups.
- Account passwords are stored only as Argon2id hashes. Session tokens are random and stored server-side as SHA-256 hashes.
- Magic-link tokens contain 256 random bits. SQLite stores a SHA-256 lookup hash and an AES-256-GCM encrypted copy, not the plaintext token.
- Public sharing uses the lookup hash. Authenticated listings decrypt the token so Copy/Open works after reloads.
- The magic-link encryption key is separate from SQLite. Production requires an explicitly configured key, and a wrong key is rejected at startup.
- Anyone with a magic link can read the shared hikes. Delete the link when access is no longer wanted.
- Database backups and the magic-link key need independent, secure backups. Losing the key can make existing encrypted tokens unrecoverable.

## Development utilities

Run these commands from `web/`:

```bash
npm test                 # Automated tests
npm run build            # Production web build
npm run update-gr-routes # Refresh the bundled GR route extract
```

The GR overlay is bundled as simplified GeoJSON, so displaying it does not require runtime calls to OpenStreetMap or magOSM.

## Data sources and attribution

- **[IGN Géoplateforme](https://www.ign.fr/geoplateforme) / [cartes.gouv.fr](https://cartes.gouv.fr/)** — base maps, geocoding, routing, and elevation services. Attribution: **cartes.gouv.fr © IGN**.
- **[OpenStreetMap contributors](https://www.openstreetmap.org/copyright)** — underlying OpenStreetMap data, licensed under [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).
- **[magOSM](https://magosm.magellium.com/)** — the bundled French GR walking-route extract derived from OpenStreetMap.
- **[AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)** — [Terrarium](https://github.com/tilezen/joerd/blob/master/docs/formats.md#terrarium)-encoded elevation tiles used for optional 3D terrain.

Required attribution is displayed in the application.

## License

Trace is available under the [MIT License](LICENSE).
