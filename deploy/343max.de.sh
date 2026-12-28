#!/usr/bin/env bash
# Pull-based deployment for 343max.de.
#
# Run on the server (shortcut: `ssh max@343max.de shoppinglist-deploy`):
#   1. fast-forwards the repo checkout to origin/main
#   2. redeploys the backend when server/ changed (docker compose up -d --build + health check)
#   3. syncs the Docker dev server project when app sources/config changed
#   4. publishes the latest GitHub Release (Ad Hoc IPA + install page + signed OTA catalog)
#      when its tag changed
#
# Everything is idempotent; markers live in $STATE_DIR and only advance after a step verified.
set -euo pipefail

REPO_DIR="${REPO_DIR:-/home/max/docker/our-shopping-list/repo}"
DEPLOY_DIR="${DEPLOY_DIR:-/home/max/docker/our-shopping-list}"
DEV_DIR="${DEV_DIR:-/home/max/docker/our-shopping-list-dev}"
STATE_DIR="${STATE_DIR:-$DEPLOY_DIR/.deploy-state}"
DATA_DIR="$DEPLOY_DIR/data"
OTA_KEY="${OTA_KEY:-$DEPLOY_DIR/ota/signing-key.pem}"
PUBLIC_URL="${PUBLIC_URL:-https://shoppinglist.343max.de}"
REPO_SLUG="${REPO_SLUG:-343max/our-shopping-list}"
BRANCH="${BRANCH:-main}"

mkdir -p "$STATE_DIR"
LOG="$STATE_DIR/pull.log"
log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" | tee -a "$LOG"; }
fail() { log "ERROR: $*"; exit 1; }

# 0. Update the checkout. Re-exec when HEAD moved so a changed version of this script takes effect.
if [ "${DEPLOY_REFRESHED:-0}" != "1" ]; then
  before=$(git -C "$REPO_DIR" rev-parse HEAD)
  git -C "$REPO_DIR" fetch --quiet origin "$BRANCH"
  git -C "$REPO_DIR" reset --hard --quiet "origin/$BRANCH"
  after=$(git -C "$REPO_DIR" rev-parse HEAD)
  if [ "$before" != "$after" ]; then
    export DEPLOY_REFRESHED=1
    exec bash "$REPO_DIR/deploy/343max.de.sh" "$@"
  fi
fi
COMMIT=$(git -C "$REPO_DIR" rev-parse HEAD)

# True when the given paths differ between the marker commit and HEAD (or no marker yet).
changed_since() {
  local marker_file=$1
  shift
  [ -f "$marker_file" ] || return 0
  local last
  last=$(cat "$marker_file")
  [ "$last" = "$COMMIT" ] && return 1
  if git -C "$REPO_DIR" cat-file -e "$last^{commit}" 2>/dev/null; then
    ! git -C "$REPO_DIR" diff --quiet "$last" "$COMMIT" -- "$@"
  else
    return 0
  fi
}

# 1. Backend.
if changed_since "$STATE_DIR/backend.commit" server/; then
  log "Deploying backend ${COMMIT:0:10}"
  # Never touch .env, data/, ota/ (signing key), .deploy-state/ or the repo checkout itself.
  rsync -a --delete \
    --exclude '.env' --exclude 'data' --exclude 'ota' --exclude 'repo' --exclude '.deploy-state' \
    --exclude '.env.example' --exclude 'README.md' --exclude '*.test.ts' \
    "$REPO_DIR/server/" "$DEPLOY_DIR/"
  (cd "$DEPLOY_DIR" && docker compose up -d --build)
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 5 "$PUBLIC_URL/api/health" >/dev/null 2>&1; then ok=1; break; fi
    sleep 1
  done
  [ "$ok" = 1 ] || fail "Backend health check failed: $PUBLIC_URL/api/health"
  echo "$COMMIT" > "$STATE_DIR/backend.commit"
  log "Backend healthy"
else
  log "Backend unchanged"
fi

# 2. Dev server (source is bind-mounted into the container; workspace or lockfile changes rebuild the image).
if changed_since "$STATE_DIR/dev.commit" src/ Modules/ app.json callstack.json package.json bun.lock tsconfig.json; then
  log "Syncing dev server project ${COMMIT:0:10}"
  mkdir -p "$DEV_DIR/project/src" "$DEV_DIR/project/Modules"
  rsync -a --delete "$REPO_DIR/src/" "$DEV_DIR/project/src/"
  rsync -a --delete \
    --exclude 'node_modules' --exclude '.build' --exclude '.swiftpm' --exclude 'nitrogen' \
    "$REPO_DIR/Modules/" "$DEV_DIR/project/Modules/"
  for file in app.json callstack.json package.json bun.lock tsconfig.json; do
    cp "$REPO_DIR/$file" "$DEV_DIR/project/$file"
  done
  if changed_since "$STATE_DIR/dev.commit" package.json bun.lock Modules/; then
    (cd "$DEV_DIR" && docker compose up -d --build)
  else
    (cd "$DEV_DIR" && docker compose up -d)
  fi
  (cd "$DEV_DIR" && docker compose ps --status running --services | grep -qx 'our-shopping-list-dev') \
    || fail "Dev server container is not running"
  echo "$COMMIT" > "$STATE_DIR/dev.commit"
  log "Dev server synced"
else
  log "Dev server unchanged"
fi

# 3. Latest GitHub Release -> /install/ + OTA catalog.
publish_release() (
  local tag=$1
  set -euo pipefail
  [ -f "$OTA_KEY" ] || fail "OTA signing key missing: $OTA_KEY"
  local tmp
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  local base="https://github.com/$REPO_SLUG/releases/download/$tag"
  mkdir -p "$tmp/ota-release" "$tmp/install-page"
  for asset in app.ipa manifest.plist install-page.tar.gz ota-release.tar.gz release-info.json; do
    curl -fsSL --retry 3 -o "$tmp/$asset" "$base/$asset" || fail "Could not download $asset for $tag"
  done
  tar -xzf "$tmp/ota-release.tar.gz" -C "$tmp/ota-release"
  tar -xzf "$tmp/install-page.tar.gz" -C "$tmp/install-page"

  local release_id message fingerprint
  release_id=$(jq -r '.releaseId // empty' "$tmp/release-info.json")
  message=$(jq -r '.message // ""' "$tmp/release-info.json")
  fingerprint=$(jq -r '.fingerprint // empty' "$tmp/release-info.json")
  [ -n "$release_id" ] || fail "release-info.json has no releaseId"
  [ -n "$fingerprint" ] || fail "release-info.json has no fingerprint"

  log "Publishing OTA release $release_id ($fingerprint)"
  docker run --rm --network host \
    -v "$REPO_DIR/ota-selfhost:/tools:ro" \
    -v "$REPO_DIR/callstack.json:/callstack.json:ro" \
    -v "$tmp/ota-release:/release:ro" \
    -v "$OTA_KEY:/key.pem:ro" \
    -v "$DATA_DIR/ota:/data/ota" \
    -w /tools oven/bun:1 bun run /tools/publish.ts /release \
      --target-dir /data/ota --key-file /key.pem --callstack /callstack.json \
      --release-id "$release_id" --message "$message" \
    || fail "OTA publish failed"

  mkdir -p "$DATA_DIR/install"
  # Keep unlisted dev install bundles (data/install/dev-*) alongside the production page.
  rsync -a --delete --exclude 'dev-*' "$tmp/install-page/" "$DATA_DIR/install/"
  cp "$tmp/app.ipa" "$DATA_DIR/install/app.ipa"
  cp "$tmp/manifest.plist" "$DATA_DIR/install/manifest.plist"

  # Verify everything is live before advancing the marker.
  curl -fsS --max-time 10 "$PUBLIC_URL/ota/shoppinglist/ios/production/$fingerprint/catalog.json" \
    | jq -e --arg rid "$release_id" '.payload | fromjson | .releases | map(.releaseId) | index($rid) != null' >/dev/null \
    || fail "Catalog does not list $release_id"
  curl -fsS --max-time 10 "$PUBLIC_URL/install/manifest.plist" | grep -q "$PUBLIC_URL/install/app.ipa" \
    || fail "manifest.plist does not reference $PUBLIC_URL/install/app.ipa"
  local local_size remote_size
  local_size=$(stat -c %s "$tmp/app.ipa")
  remote_size=$(curl -fsSI --max-time 10 "$PUBLIC_URL/install/app.ipa" | tr -d '\r' | awk 'tolower($1) == "content-length:" { print $2 }')
  [ "$remote_size" = "$local_size" ] || fail "IPA size mismatch: local $local_size, served ${remote_size:-unknown}"
  echo "$tag" > "$STATE_DIR/release.tag"
  log "Release $tag live: $PUBLIC_URL/install/"
)

release_status=$(curl -sSL --max-time 15 -o "$STATE_DIR/latest-release.json" -w '%{http_code}' \
  "https://api.github.com/repos/$REPO_SLUG/releases/latest") || fail "Could not reach GitHub for the latest release"
if [ "$release_status" = "404" ]; then
  release_tag=""
  : > "$STATE_DIR/latest-release.json"
elif [ "$release_status" = "200" ]; then
  release_tag=$(jq -r '.tag_name // empty' "$STATE_DIR/latest-release.json")
else
  fail "GitHub returned HTTP $release_status for the latest release"
fi
if [ -z "$release_tag" ]; then
  log "No published release yet"
elif [ "$(cat "$STATE_DIR/release.tag" 2>/dev/null || true)" = "$release_tag" ]; then
  log "Release unchanged ($release_tag)"
else
  publish_release "$release_tag"
fi

log "Done"
