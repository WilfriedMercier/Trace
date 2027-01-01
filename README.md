# Cartes gouv — minimal React map

A minimal React (Vite) web app showing an interactive WebGL map centered on France,
built with [MapLibre GL JS](https://maplibre.org/) and using layers served by the
official [cartes.gouv.fr](https://cartes.gouv.fr) instance
(IGN Géoplateforme WMTS, open data, no API key required).

Layers available:

- **Plan IGN** — `GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2` (default view)
- **Plan IGN HD** — `IGNF_PLAN-IGN-HD` (public WMTS layer; no API key required)
- **Scan Régional** — `IGNF_CARTES_SCAN-REGIONAL` (topographic WMTS layer)
- **MNT BD ALTI (relief)** — `ELEVATION.SLOPES` (terrain relief from BD ALTI®)
- **Satellite** — `ORTHOIMAGERY.ORTHOPHOTOS` (aerial imagery)

The layer picker has separate tabs for base maps and overlays. Overlays can be
enabled independently and displayed over any base map:

- **Routes** — `TRANSPORTNETWORKS.ROADS`
- **Hydrologie** — `HYDROGRAPHY.BCAE.LATEST` (latest BCAE edition)

Attribution is displayed automatically ("cartes.gouv.fr © IGN").
The base-map tab shows a preview for each map, served from local images in
`public/previews/` so they display even when the IGN API is unavailable. SCAN 25 is not
currently published in the public Géoplateforme WMTS catalog; use Plan IGN HD
as the detailed IGN alternative.

The map opens in 2D. Use the 2D/3D switch to enable terrain from AWS Terrain
Tiles (Terrarium-encoded raster DEM); the map tilts when 3D is enabled. In 3D
mode, the elevation control adjusts the terrain multiplier from 0.5× to 10×,
defaulting to 1×.

The place search uses the Géoplateforme geocoding API
(`https://data.geopf.fr/geocodage/search`), which is accessible without an API
key. Search is disabled while offline and shows a spinner while awaiting results.

The hike-drawing tool calculates pedestrian routes through the Géoplateforme
navigation API (`bdtopo-osrm`, shortest-path optimization). Requests are
debounced and serialized with at least 400 ms between calls, half the service's
published rate limit. Undo/redo reuse cached routes, inserting a midpoint keeps
the current route, and moving a waypoint requests a new route only after it is
dropped. The map and elevation profile update from the returned route; the
interface shows a loading overlay while it is being calculated.
Press Escape on the web or Android Back to cancel the calculation and revert
the pending waypoint edit.

The right-side import panel accepts multiple GeoJSON and GPX files by file
picker or drag-and-drop. GeoJSON `LineString`/`MultiLineString` features,
`MultiPoint` geometries, ordered collections of `Point` features, and GPX
tracks/routes are supported when every point has valid longitude, latitude,
and elevation values. Feature collections with separate waypoint `Point`s and
route `LineString`s are supported; when elevations are stored in the
`data.elevationData` profile, those samples are paired with `profileLngLats` to
build the path. Invalid files display an error and are not added. Loaded paths
are drawn on the map, and each file has a control to fit the map to its entire
path. Duplicate filenames are ignored; the panel lists files without their
extensions. The list can be reordered by dragging, sorted alphabetically
(A → Z, Z → A, or unsorted), and filtered with an accent-insensitive fuzzy
search.

Centering a loaded track opens an elevation profile panel. Hovering the plot
shows distance, remaining distance, elevation, cumulative ascent/descent, and
the corresponding point on the map. The desktop tooltip stays opposite the
cursor, while touch or narrow-screen input shows a compact summary above the
graph. On touch, tapping outside the graph hides the summary.
Only the active track displays shaded start and finish flags; they remain
visible when the map is tilted into 3D.

The interface adapts to phone and tablet screens. MapLibre's touch gestures
support panning, pinch zooming, and rotation.

Rotate the map by holding **Shift** while scrolling on a trackpad. With a mouse,
hold **Ctrl** and drag with the left button (or use the right button and drag).
Regular scrolling continues to zoom the map.

Use the location button at the bottom right to show your current position and
its approximate accuracy radius. The first fix centers the map; subsequent
updates do not prevent manual navigation. Press the button again to stop
sharing your position with the map. The button spins while awaiting the first
position. A recent cached or approximate position may appear first while
high-accuracy tracking continues. On Android, the WebView and device choose the
available location providers; GPS and network availability depend on device
settings and permissions. Location access requires permission and, in a browser,
a secure context (HTTPS or localhost).

## Authentication

The account menu provides sign-in and sign-out. Accounts are provisioned by an
administrator; public registration is not available. Run `npm run create-user`
in a terminal to create an account. Password entry is masked, and the password
is stored only as an Argon2id hash in SQLite, never as plaintext or reversible
encryption. Session tokens are random, held in `HttpOnly` cookies, and stored
in the database only as SHA-256 hashes.

The default database is `data/auth.sqlite`. Set `DATABASE_PATH` to use a
different location. The database directory and file are restricted to the
current OS user. Use Node.js 22.13 or newer.

For production, build the frontend and start the Node server with
`APP_ORIGIN` set to the exact public HTTPS origin (for example
`https://maps.example.com`). The server refuses to start without it and marks
session cookies `Secure`. The server binds to loopback by default; terminate
TLS at a trusted reverse proxy and do not expose the app over plain HTTP.
If the proxy forwards `X-Forwarded-For`, set `TRUST_PROXY=1` only when it
overwrites that header with the verified client address.
`npm run preview` builds and starts this same production server. `npm run dev`
also runs the authentication API through Vite's development middleware.

## Saved hikes

While signed in, imported hikes and hikes saved from the drawing panel are
stored in the same SQLite database, and every action (rename, color change,
delete, move, reorder, folder create/rename/delete) is written to it. Signing
in loads the user's folders and hikes; signing out removes them from the
interface.

- `folders(id PK uuid, user_email FK → users, name, position)`
- `hikes(id PK uuid, user_email FK → users, folder_id FK → folders, file_name,
  display_name, color, position, geojson)`

- `map_views(user_email PK FK → users, lng, lat, zoom)`: the last map centre
  and zoom, saved while signed in and restored at the next sign-in
  (`PUT /api/library/view`). The Android app keeps it in local storage instead.

Hikes use UUIDs, so several hikes may share a name. A composite foreign key
(`folder_id`, `user_email`) ensures a hike can only be in a folder of its own
user; deleting a folder deletes its hikes, and deleting a user deletes all their
data.

## Magic links

A signed-in user can create a read-only link to one or more hikes from the
hike panel and manage them from the magic link panel (account menu). The link
is `<server>/share/<token>` (the older `/?share=<token>` still works), where the
token is 256 random bits (base64url). SQLite stores its SHA-256 hash in
`token_hash` and an AES-256-GCM encrypted copy in `token_encrypted`, with
`magic_link_hikes(link_id FK, hike_id FK, position)` linking hikes. Public
opening uses the hash; authenticated library listings decrypt the token so
Copy/Open continues to work after reloads. A hike can belong to several links;
deleting a hike or a link cascades. Opening a link needs no login and shows a
simplified map with a collapsible, non-closable elevation profile
(`GET /api/shared/:token`).

The 32-byte encryption key is separate from SQLite. Development generates
`<DATABASE_PATH>.key` with mode `0600` when needed; this file is gitignored and
must be backed up separately from the database. Set
`MAGIC_LINK_ENCRYPTION_KEY` to a base64url-encoded 32-byte key, or
`MAGIC_LINK_KEY_FILE` to a key-file path, to provide it explicitly. Production
requires one of these two settings. Losing or changing the key prevents
Copy/Open decryption; an encrypted key-check record makes a wrong key fail at
startup. Back it up securely and do not include it in database-only backups. Original plaintext tokens are migrated to hashes and ciphertext without
changing their URLs. Hash-only development schemas cannot be converted because
their raw tokens are unrecoverable; use a fresh database or a plaintext backup.
Rolling back to older schemas requires a pre-migration backup.

On Android, links are created, listed, opened and deleted on the server once signed in
(hikes must be synced first), and opening one shows the same simplified view
with a back button. The app declares an `http(s)://*/share/` intent filter, so
links open in the app (`DeepLinkPlugin`); because the server is user-defined
they cannot be verified, so on Android 12+ enable *Open supported links* for
Trace in the system app settings.

## Run

## GR routes

The **GR (OpenStreetMap)** overlay uses a bundled extract of French national
walking routes from magOSM, itself derived daily from OpenStreetMap. The local
GeoJSON is simplified for browser rendering and loaded without runtime calls to
OpenStreetMap or magOSM. Refresh it with `npm run update-gr-routes`.

Data: © OpenStreetMap contributors, licensed under the ODbL. The required
attribution is displayed with the map overlay.

```bash
cd web
npm install
npm run dev
```

Then open http://localhost:5173. All `npm run ...` commands mentioned above run
from `web/`.

## Android app

The repository is split into `web/` (the React app and Node server) and
`android/` (a [Capacitor](https://capacitorjs.com) wrapper that packages
`web/dist` in `android/project`). It needs JDK 21 and the Android SDK
(`android/project/local.properties` with `sdk.dir=...`).

```bash
cd web && npm install && cd ../android && npm install
VITE_API_BASE=https://maps.example.com JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 npm run apk
```

The debug APK is written to
`android/project/app/build/outputs/apk/debug/app-debug.apk`. `npm run sync`
only rebuilds the web app and syncs it into the native project, and `npm run
open` opens it in Android Studio. The map, previews, GR routes, file import and
routing work inside the app. Hikes and folders are stored on the device in
IndexedDB (`web/src/localLibrary.js`) and reloaded at every launch; magic links
need a signed-in account (see Magic links).

Sign-in on Android needs a server you deploy yourself (the Node server in
`web/server`). The menu's **Paramètres** panel takes its address and tests it
(`GET /api/health`); sign-in stays disabled until the server answers, and the
saved server is re-checked at every launch. Requests go through Capacitor's
native HTTP client (spaced at least 1 s apart), so no CORS or cookie setup is
needed. The app sends `X-Trace-Client: native`, receives a session token at
login and authenticates with `Authorization: Bearer`. Cleartext `http://`
servers are allowed for local testing; use HTTPS in production.

Once signed in, new hikes and non-empty folders are transferred automatically
in both directions; empty folders are never sent. The **Randonnées** panel shows
a sync button for the remaining differences. A confirmation
dialog lists what will be downloaded (hikes and folders only on the server) and
uploaded (those only on the device), then shows progress and the result.
Items are matched by id and downloaded folders keep their id locally, so a hike
added offline to a synced folder is uploaded into that same folder. Nothing is
deleted or overwritten by a sync.
The sync button shows download and/or upload arrows when the server has
new data and/or the device does, and is disabled once everything is synced.
Hikes or folders whose name or colour differ are listed as separate choices
(keep the device version or the server version), each asked independently.
Moving a hike to another folder, or reordering hikes or folders, counts as a
difference too. The status is
re-checked after every change in the hike panel and every 30 seconds; empty
folders alone never make a sync necessary. A successful sync closes the dialog and
shows a short notice. While signed in, deleting a hike or folder in the app
also deletes it on the server; while signed out, deletions stay local.

On Android, place search is disabled when the device has no validated internet
connection or when the geocoding service does not respond promptly. Native
connectivity changes are monitored continuously;
an unavailable service is checked again automatically.
The current drawing and its undo history are saved locally; an unfinished
request is restarted when the app returns to the foreground or is reopened.
Android does not guarantee that requests continue while the app is
backgrounded. Discarding the drawing clears its draft; saving it clears the
draft after the hike has been stored.
Android Back closes the active search or menu, and closes the drawing panel
with its normal discard confirmation. It does not exit the app.

On Android, the menu's **Cartes hors ligne** panel can download, rename and delete
regions of the default Plan IGN layer. Pan and zoom beneath the selection
rectangle; the estimate is approximate, and downloads include zoom levels
0–14 for new maps. Existing higher-zoom downloads remain available and can be
resumed at their original zoom limit. Free device space and WebView quota are checked
before and during download. Downloads are limited to four tile requests per
second and show their average speed and estimated remaining time. Failed, cancelled, or interrupted downloads
remain in the panel and can be resumed from their saved tiles.
The tiles are already losslessly compressed as PNG; storage checks use an
approximate per-tile estimate of their compressed file size.
If IGN reports that a tile has no data, the download continues and the panel
shows the number of unavailable tiles. A lower-resolution saved tile is used
where possible; otherwise that area is blank.
The map outlines the merged selected areas of locally saved maps, including the
whole selected area of a partially downloaded map once it contains tiles.
Saved tiles are preferred over the network, and at higher zoom levels they are
enlarged if the network is unavailable. Android may remove WebView storage
under storage pressure if persistent storage is not granted. Other map layers, elevation data and routing are not
downloaded and still require their respective online services.
