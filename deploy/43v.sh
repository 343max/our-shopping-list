#!/usr/bin/env bash
# Pull-based deployment for the scanner reader on 43v.
#
# Run on the host with the USB barcode scanner (shortcut: `ssh max@43v.de scanner-deploy`):
#   1. fast-forwards the repo checkout to origin/main
#   2. redeploys scanner/ when it changed (docker compose up -d --build)
#   3. waits for the new container to log "Ready to scan!"
set -euo pipefail

REPO_DIR="${REPO_DIR:-/home/max/docker/our-shopping-list-scanner/repo}"
DEPLOY_DIR="${DEPLOY_DIR:-/home/max/docker/our-shopping-list-scanner}"
STATE_DIR="${STATE_DIR:-$DEPLOY_DIR/.deploy-state}"
BRANCH="${BRANCH:-main}"

mkdir -p "$STATE_DIR"
LOG="$STATE_DIR/pull.log"
log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" | tee -a "$LOG"; }
fail() { log "ERROR: $*"; exit 1; }

if [ "${DEPLOY_REFRESHED:-0}" != "1" ]; then
  before=$(git -C "$REPO_DIR" rev-parse HEAD)
  git -C "$REPO_DIR" fetch --quiet origin "$BRANCH"
  git -C "$REPO_DIR" reset --hard --quiet "origin/$BRANCH"
  after=$(git -C "$REPO_DIR" rev-parse HEAD)
  if [ "$before" != "$after" ]; then
    export DEPLOY_REFRESHED=1
    exec bash "$REPO_DIR/deploy/43v.sh" "$@"
  fi
fi
COMMIT=$(git -C "$REPO_DIR" rev-parse HEAD)

changed=0
marker="$STATE_DIR/scanner.commit"
if [ ! -f "$marker" ]; then
  changed=1
else
  last=$(cat "$marker")
  if [ "$last" != "$COMMIT" ]; then
    if git -C "$REPO_DIR" cat-file -e "$last^{commit}" 2>/dev/null; then
      if ! git -C "$REPO_DIR" diff --quiet "$last" "$COMMIT" -- scanner/; then changed=1; fi
    else
      changed=1
    fi
  fi
fi

if [ "$changed" = 1 ]; then
  log "Deploying scanner ${COMMIT:0:10}"
  # Never touch .env, node_modules/, .deploy-state/ or the repo checkout itself.
  rsync -a --delete \
    --exclude '.env' --exclude 'node_modules' --exclude 'repo' --exclude '.deploy-state' \
    "$REPO_DIR/scanner/" "$DEPLOY_DIR/"
  (cd "$DEPLOY_DIR" && docker compose up -d --build)
  ok=0
  for _ in $(seq 1 20); do
    if docker compose -f "$DEPLOY_DIR/docker-compose.yml" logs --no-color --tail 40 scanner 2>/dev/null | grep -q 'Ready to scan!'; then
      ok=1
      break
    fi
    sleep 1
  done
  [ "$ok" = 1 ] || fail "Scanner did not report 'Ready to scan!' (see docker compose logs)"
  echo "$COMMIT" > "$marker"
  log "Scanner running"
else
  log "Scanner unchanged"
fi

log "Done"
