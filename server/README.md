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
| POST | `/api/scan` | `X-Scan-Key: <scan key>`; `{ "barcode": "3017620422003" }` plus optional `listId`, `listName`, `name` |

### Scanning

`POST /api/scan` resolves the target list (`listId` → `listName` → `SCAN_LIST_NAME`, created if missing),
looks the barcode up on Open Food Facts (cached in SQLite; an explicit `name` skips the lookup, unknown
barcodes become "Unknown product"), and adds the item with `source: "scan"`. Scanning the same barcode
again increments its quantity; scanning an item that is already checked moves it back to the open list.

```sh
curl -X POST https://shoppinglist.343max.de/api/scan \
  -H 'X-Scan-Key: <SCAN_KEY>' -H 'Content-Type: application/json' \
  -d '{"barcode":"3017620422003"}'
```

## Deploy

Runs on `343max.de` (Hetzner) in `/home/max/docker/our-shopping-list` behind Caddy:

```sh
docker compose up -d --build
```

Caddy (in `/home/max/docker/webserver`) proxies `shoppinglist.343max.de` to `http://our-shopping-list:3000`
on the external `caddy` network. The SQLite file lives in `./data/shopping-list.db`.

## Over-the-air updates (nitro-ota)

The backend also serves the static OTA files from `data/ota` (inside the same `./data` volume):

- `GET /ota/<projectId>/<platform>/<channel>/<fingerprint>/catalog.json` — signed catalog (no-cache)
- `GET /ota/objects/*`, `/ota/patches/*`, `/ota/assets/*` — content-addressed objects (immutable)

The app configures `CallstackOTADriver` with `callstack.json` (project `shoppinglist`, catalog base
`https://shoppinglist.343max.de/ota`, public key `shoppinglist-1`). The Ed25519 signing key stays
off the server, in `~/Library/Application Support/shoppinglist-ota/signing-key.pem` on the Mac.

```sh
# after a native build with ota.enabled archived its ota/ folder to artifacts/ios-1.0.0/ota:
bun run nitro-ui bundle-ota --platform ios --base-dir artifacts/ios-1.0.0/ota \
  --output-dir dist/ota-rel-002 --release-id rel_002
bun run ota-selfhost/publish.ts dist/ota-rel-002 --release-id rel_002 --channel production
```

`publish.ts` copies the objects into the local www directory, signs the catalog and rsyncs
everything to `/home/max/docker/our-shopping-list/data/ota/` on `343max.de`.
