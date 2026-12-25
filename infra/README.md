# Infrastructure runbook

Everything below is the state of the deployment on 2026-12-25. No secrets are stored in this repo.

## Hosts

| Host | Role | Tailnet |
| --- | --- | --- |
| `343max.de` (Hetzner, `89.58.33.181`) | Backend + OTA + install page, Docker dev server, Caddy, DNS API token | `100.64.0.6` |
| `43v.de` (home server) | Scanner reader container with the USB serial barcode scanner | `100.64.0.11` |
| GitHub (`343max/our-shopping-list`, public) | Source, Actions builds, Releases with the build artifacts | — |

The Mac is only a workstation: `git push`, optional `gh workflow run`, optional `scripts/dev-sync.sh`.

## Directories

### 343max.de

| Path | Contents |
| --- | --- |
| `/home/max/docker/our-shopping-list/` | Backend compose dir: `docker-compose.yml`, `Dockerfile`, `server.ts` (deployed copy), `.env` (secrets), `data/` (volume: `shopping-list.db`, `ota/`, `install/`), `ota/signing-key.pem` (Ed25519 OTA signing key, mode 600), `.deploy-state/` (pull markers + logs) |
| `/home/max/docker/our-shopping-list/repo/` | Git checkout of this repo used by `deploy/343max.de.sh` |
| `/home/max/docker/our-shopping-list-dev/` | Dev server compose dir: `Dockerfile`, `docker-compose.yml`, `project/` (copy of app config + `src/` bind-mounted into the container) |
| `/home/max/docker/webserver/caddy/Caddyfile` | Caddy site blocks (managed manually) |
| `/home/max/bin/shoppinglist-deploy` | Wrapper: `exec /home/max/docker/our-shopping-list/repo/deploy/343max.de.sh "$@"` |

### 43v.de

| Path | Contents |
| --- | --- |
| `/home/max/docker/our-shopping-list-scanner/` | Scanner compose dir: `docker-compose.yml`, `Dockerfile`, `index.mjs`, `package*.json`, `.env` (scan key, device), `repo/` (Git checkout) |
| `/home/max/bin/scanner-deploy` | Wrapper: `exec /home/max/docker/our-shopping-list-scanner/repo/deploy/43v.sh "$@"` |

Old `bring-scanner`/`grocery-scanner` files on 43v are kept only as a backup; the container is no longer used.

## Caddy (343max.de)

`/home/max/docker/webserver/caddy/Caddyfile` contains these blocks (container `webserver-caddy-1`, reload with
`docker exec webserver-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`):

```caddyfile
shoppinglist.343max.de {
	encode zstd gzip
	reverse_proxy * http://our-shopping-list:3000 {
		flush_interval -1
	}
}
# aliases (same upstream): shopping.343max.de, lists.343max.de, list.343max.de

dev.shoppinglist.343max.de {
	handle_path /<dev-proxy-secret>/* {
		reverse_proxy http://our-shopping-list-dev:8081 {
			flush_interval -1
		}
	}
	respond "Not found" 404
}
# alias: shop-dev.343max.de (older DNS entry, same block shape)
```

- The dev-server secret path prefix is only stored in Caddy + `build/dev-proxy-url.txt` on the Mac and passed to the
  "Shop Dev" app via `-NitroUIDevServerURL`. Rotate by editing both Caddy blocks and reloading Caddy.
- The backend joins the external `caddy` network as `our-shopping-list` (`server/docker-compose.yml`).
- Dev server joins the same network as `our-shopping-list-dev` (`/home/max/docker/our-shopping-list-dev/docker-compose.yml`).

## DNS (Hetzner Cloud DNS, zone `343max.de`, id `952137`)

API token: `/home/max/.config/hetzner-dns/api-token` on 343max.de (also used for other records).
Records (all CNAME → `www.343max.de.`): `shoppinglist`, `shopping`, `lists`, `list`, `shop-dev`, `dev.shoppinglist`.
Caddy issues/renews Let's Encrypt certificates automatically once DNS resolves.

## Secrets (never in Git)

| Where | What |
| --- | --- |
| 343max.de `our-shopping-list/.env` | `ACCESS_CODES` (household codes, comma separated), `SCAN_KEY` (scanner key), `SCAN_LIST_NAME=Shopping` |
| 343max.de `our-shopping-list/ota/signing-key.pem` | OTA Ed25519 private key (matches `callstack.json` key `shoppinglist-1`) |
| 43v `our-shopping-list-scanner/.env` | `SHOPPING_LIST_SCAN_KEY`, `SCANNER_DEV`, `SCANNER_DELIMITER` |
| GitHub Actions secrets | iOS signing only: `ASC_KEY_P8`, `ASC_KEY_ID`, `ASC_ISSUER_ID` (or fallback `IOS_DIST_CERT_P12`, `IOS_DIST_CERT_PASSWORD`, `IOS_ADHOC_PROFILE`) |

No GitHub token is needed on the servers: the repo and the Release assets are public.

## Deploy runbook (manual pulls)

```
# web (backend + dev server source) and/or latest iOS Release (IPA + install page + OTA catalog)
ssh max@343max.de shoppinglist-deploy

# scanner reader on 43v
ssh max@43v.de scanner-deploy          # or: ssh -J max@343max.de max@100.64.0.11 scanner-deploy
```

`deploy/343max.de.sh`:

1. `git fetch` + reset the checkout to `origin/main`.
2. `server/**` changed → rsync `server.ts`, `Dockerfile`, `docker-compose.yml` to the compose dir (never `.env`/`data`) → `docker compose up -d --build` → health check must pass before the commit marker advances.
3. `src/**` / app config changed → rsync into the dev-server `project/` (hot reload); `package.json`/`bun.lock` changed → rebuild that container.
4. Latest GitHub Release tag differs from the published marker → download assets →
   `ota-release.tar.gz` extracted + `ota-selfhost/publish.ts` (run via the `oven/bun:1` image, key from `ota/signing-key.pem`) → `data/ota/`; `install-page.tar.gz` + `app.ipa` → `data/install/` → verify → marker.

State/logs: `/home/max/docker/our-shopping-list/.deploy-state/`. A second run with nothing new is a no-op.

`deploy/43v.sh`: fetch/reset checkout; `scanner/**` changed → rsync into the scanner dir (keep `.env`) → `docker compose up -d --build` → confirm the log says `Ready to scan!`.

First-time setup on a host: clone this repo into `<compose dir>/repo`, create the `.env` (copy `.env.example`), put the OTA key on 343max.de, and add the wrapper in `/home/max/bin/`.

## Release artifacts (GitHub Release)

`release-ios.yml` attaches to the Release:

| Asset | Used for |
| --- | --- |
| `app.ipa` | Served at `https://shoppinglist.343max.de/install/app.ipa` |
| `manifest.plist` | OTA install manifest → `https://shoppinglist.343max.de/install/manifest.plist` |
| `install-page.tar.gz` | `index.html` (+ icon/version) for `/install/` |
| `ota-release.tar.gz` | `bundle-ota` output: `release-manifest.json`, `objects/`, `patches/` |
| `release-info.json` | `tag`, `buildNumber`, `fingerprint`, `releaseId`, `message` |

## Install page & setup links

- `https://shoppinglist.343max.de/install/` — public, served by the backend from `data/install/`.
  The page builds the setup link in the browser from a household code; the code never reaches the server.
- Setup link: `de.343max.shoppinglist://setup/?endpoint=https%3A%2F%2Fshoppinglist.343max.de&secret=<code>`
  (dev app: `de.343max.shoppinglist.dev://setup/?…`).
- Ad Hoc profile: `iOS Team Ad Hoc Provisioning Profile: de.343max.shoppinglist` (9 registered devices, expires 2027-10-21).
  New devices must be added to the profile before they can install the IPA.

## Checks / troubleshooting

- `curl https://shoppinglist.343max.de/api/health`
- `https://shoppinglist.343max.de/ota/shoppinglist/ios/production/<fingerprint>/catalog.json` (catalog version + releases)
- `https://shoppinglist.343max.de/install/` (latest IPA)
- `tail /home/max/docker/our-shopping-list/.deploy-state/pull.log` on 343max.de
- `docker logs -f our-shopping-list-dev-our-shopping-list-dev-1` on 343max.de (dev server + device console output)
- `docker compose -f /home/max/docker/our-shopping-list-scanner/docker-compose.yml logs -f` on 43v
