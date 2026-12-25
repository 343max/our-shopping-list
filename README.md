# Our Shopping List

A shared household shopping list: a native iOS app built with [NitroUI](https://nitro-ui.com), a small
self-hosted backend, and a barcode scanner reader that adds products to the list remotely.

| Part | Where | What |
| --- | --- | --- |
| App | `src/`, `ios/`, `android/` | NitroUI (React + TypeScript → native UIKit views). Lists, items, live polling, setup links, over-the-air updates |
| Backend | `server/` | Bun + SQLite. Lists/items API, `/api/scan` (barcode → product lookup → list entry), `/ota/*` (signed OTA catalog + objects), `/install/*` (Ad Hoc IPA + install page) |
| Scanner reader | `scanner/` | Tiny container for the USB serial barcode scanner: reads a code and `POST`s it to `/api/scan` |
| OTA tooling | `ota-selfhost/` | Signs the OTA catalog on the server and publishes `bundle-ota` output; install page template |
| Deploy | `deploy/` | Pull scripts run on the servers (`343max.de`, `43v`) to deploy code and publish the latest GitHub Release |
| Infra docs | `infra/README.md` | Hosts, directories, DNS, Caddy, secrets, release + deploy runbook |

## Install (iPhone)

1. Open <https://shoppinglist.343max.de/install/> in Safari on the iPhone and tap **Install** (Ad Hoc build for registered devices).
2. Configure the app with a setup link (sent to you separately):

   ```
   de.343max.shoppinglist://setup/?endpoint=https%3A%2F%2Fshoppinglist.343max.de&secret=<household code>
   ```

   The setup link fills in server and household code and joins. The code is never part of the app bundle.
3. Scan products with the barcode scanner — they appear in the **Shopping** list within a couple of seconds.

## Development

```sh
bun install
bun run typecheck
bun test server          # backend + publisher tests
bun run start            # local dev server (Fast Refresh) for a Debug build
bun run ios --device <UDID>   # build & launch Debug on simulator or device
```

A Debug build ("Shop Dev", bundle `de.343max.shoppinglist.dev`) can also connect to the Docker dev server
hosted at `https://dev.shoppinglist.343max.de/<secret path>` (path is kept on the server, see `infra/README.md`).
`scripts/dev-sync.sh` pushes local `src/` changes to that container for immediate hot reload.

## Releases

iOS releases are deliberate (manual or tag):

```sh
gh workflow run release-ios.yml          # or: git tag v1.0.0 && git push origin v1.0.0
gh run watch
ssh max@343max.de shoppinglist-deploy    # pulls the new Release: publishes IPA, install page and OTA catalog
```

- `release-ios.yml` (GitHub-hosted `xcode-27` runner) archives the app, signs and exports the Ad Hoc IPA,
  builds the OTA release with `nitro-ui bundle-ota`, and attaches everything to a **GitHub Release**.
- `shoppinglist-deploy` on `343max.de` pulls the repo + latest Release, signs the OTA catalog with the
  key stored on the server, and publishes `data/ota` and `data/install`.
- Scanner reader: `ssh max@43v.de scanner-deploy` (or via `-J max@343max.de`) rebuilds `scanner/` when changed.

See `infra/README.md` for the full runbook (hosts, secrets, DNS, Caddy, troubleshooting).

## More docs

- `server/README.md` — backend API, `/api/scan`, OTA + install hosting, tests
- `scanner/README.md` — scanner reader configuration
- `infra/README.md` — infrastructure runbook
