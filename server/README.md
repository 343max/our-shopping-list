# Our Shopping List — backend

Single-file Bun + SQLite API used by the NitroUI app and the barcode scanner bridge.

## Run locally

```sh
ACCESS_CODES=dev-code SCAN_KEY=dev-scan-key DB_PATH=./data/dev.db bun run server.ts
```

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DB_PATH` | `./data/shopping-list.db` | SQLite database file (`/data/...` in Docker) |
| `ACCESS_CODES` | required | Comma-separated household codes; the app sends `Authorization: Bearer <code>` |
| `SCAN_KEY` | optional | Enables `/api/scan` via `X-Scan-Key` (an access code works there too) |
| `SCAN_LIST_NAME` | `Shopping` | List that scans go to; created on first use |
| `OPEN_FOOD_FACTS_URL` | `https://world.openfoodfacts.org` | Base URL for barcode lookups |

## API

All responses are JSON. Everything except `/api/health` needs `Authorization: Bearer <access code>`.

| Method | Path | Body / notes |
| --- | --- | --- |
| GET | `/api/health` | Public health check |
| GET | `/api/lists` | List summaries with counts and a preview of open items |
| POST | `/api/lists` | `{ "name": "Weekly shop" }` |
| GET | `/api/lists/:id` | List plus items (open first, then checked) |
| PATCH | `/api/lists/:id` | `{ "name": "..." }` |
| DELETE | `/api/lists/:id` | Deletes the list and its items |
| POST | `/api/lists/:id/items` | `{ "name": "Milk", "quantity": 1 }` — same name/barcode bumps quantity or reopens a checked item |
| PATCH | `/api/lists/:id/items/:itemId` | Any of `{ "checked": true, "name": "...", "quantity": 2, "note": "..." }` |
| DELETE | `/api/lists/:id/items/:itemId` | Remove an item |
| POST | `/api/lists/:id/clear-checked` | Delete all checked items |
| POST | `/api/scan` | `X-Scan-Key: <scan key>`; `{ "barcode": "3017620422003" }` (or legacy `"ean"`) plus optional `listId`, `listName`, `name`. `barcode` must be 1–256 printable characters with no control characters and not whitespace-only; it is stored verbatim |

### Scanning

`POST /api/scan` resolves the target list (`listId` → `listName` → `SCAN_LIST_NAME`, created if missing),
and accepts scanned codes from EAN/UPC, QR or Code 128 (1–256 printable characters, not whitespace-only,
no control characters). The code is stored verbatim without trimming or normalization.

Only retail GTIN/EAN codes (digits only, 8, 12, 13 or 14 characters) are looked up on Open Food Facts
(cached in SQLite). For all other payloads — and whenever an explicit `name` is given — no Open Food Facts
request is made: the provided `name` is used, otherwise a cached product if one exists, otherwise the item
becomes `"Unknown product"`. The item is added with `source: "scan"`. Scanning the same barcode again
increments its quantity; scanning an item that is already checked moves it back to the open list.

```sh
curl -X POST https://shoppinglist.343max.de/api/scan \
  -H 'X-Scan-Key: <SCAN_KEY>' -H 'Content-Type: application/json' \
  -d '{"barcode":"3017620422003"}'
```

## Tests

```sh
bun test server     # auth, lists/items, scan (stubbed Open Food Facts), /ota + /install serving
```

## Deploy

Runs on `343max.de` (Hetzner) in `/home/max/docker/our-shopping-list`, behind Caddy. Deployed by
`ssh max@343max.de shoppinglist-deploy` (which runs `deploy/343max.de.sh` from the repo checkout on the server):
it rsyncs `server.ts`, `Dockerfile` and `docker-compose.yml` from `server/` when they changed (leaving
`.env` and `data/` alone), then `docker compose up -d --build` and checks `/api/health`.

Caddy (in `/home/max/docker/webserver`) proxies `shoppinglist.343max.de` to `http://our-shopping-list:3000`
on the external `caddy` network. Persistent state lives in `./data` (the SQLite file, `ota/`, `install/`).

## Static hosting: OTA updates and install page

The backend serves two static trees from the `./data` volume:

| Path | Directory | Caching |
| --- | --- | --- |
| `GET /ota/<projectId>/<platform>/<channel>/<fingerprint>/catalog.json` | `data/ota/` | `no-cache` |
| `GET /ota/objects/*`, `/ota/patches/*`, `/ota/assets/*` | `data/ota/` | `public, max-age=31536000, immutable` |
| `GET /install/` (alias `/install`) → `index.html` | `data/install/` | `no-cache` |
| `GET /install/manifest.plist`, `/install/app.ipa`, `/install/icon.png` | `data/install/` | `no-cache` |

`INSTALL_DIR` and `OTA_DIR` can override the directories (default: next to `DB_PATH`).
Both trees are written by `deploy/343max.de.sh` from the latest GitHub Release; see `ota-selfhost/README.md`
for the publisher and the install-page builder. The OTA Ed25519 signing key lives only on `343max.de`
(`/home/max/docker/our-shopping-list/ota/signing-key.pem`, mode 600).
