# OTA tooling

Two small tools, both run by `deploy/343max.de.sh` on the server (and by `release-ios.yml` for the install page):

## `publish.ts` — sign and publish an OTA release

Takes the output of `nitro-ui bundle-ota` and adds it to the signed catalog served at
`https://shoppinglist.343max.de/ota/…`. Stateless: the current catalog (version, older releases,
revocations) is read from the live URL, so it can run anywhere with network access.

```sh
bun run ota-selfhost/publish.ts dist/ota-release \
  --target-dir /home/max/docker/our-shopping-list/data/ota \
  --key-file /home/max/docker/our-shopping-list/ota/signing-key.pem \
  --release-id rel-123 --message "What changed"
```

| Option | Meaning |
| --- | --- |
| `--target-dir` (or `OTA_TARGET_DIR`) | Static OTA directory: `objects/`, `patches/`, `<project>/<platform>/<channel>/<fingerprint>/catalog.json` |
| `--key-file` (or `OTA_SIGNING_KEY` env with PEM text) | Ed25519 signing key matching a key in `callstack.json` |
| `--release-id`, `--channel`, `--message`, `--rollout`, `--force`, `--revoke`, `--expires-days` | Release fields |
| `--callstack <path>` | Alternative `callstack.json` (tests) |

## `build-install.ts` — render the `/install/` page bundle

```sh
bun run ota-selfhost/build-install.ts --version 1.0.0 --build 42 --out dist/install \
  --base-url https://shoppinglist.343max.de \
  --icon ios/NitroUI/Assets.xcassets/AppIcon.appiconset/AppIcon.png
```

Writes `index.html`, `manifest.plist` and `icon.png` into `--out`. The page has the **Install** button
(`itms-services://?action=download-manifest&url=https://shoppinglist.343max.de/install/manifest.plist`)
and builds the setup link `de.343max.shoppinglist://setup/?endpoint=…&secret=…` in the browser from a
household code — the code never leaves the device. Templates live in `ota-selfhost/install-page/`.
