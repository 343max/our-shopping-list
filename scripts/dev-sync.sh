#!/bin/sh
# Sync src/ to the Docker dev server on 343max.de. The container bind-mounts project/src
# and rebuilds on change, so connected dev builds hot-reload a few seconds later.
#
#   scripts/dev-sync.sh            push local src/ to the server
#   scripts/dev-sync.sh --logs     follow the remote dev server log (JS console, rebuilds)
#
# Dev server URL (for launch argument -NitroUIDevServerURL):
#   https://dev.shoppinglist.343max.de/<secret>   (secret is in build/dev-proxy-secret.txt)
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOST=343max.de
DIR=/home/max/docker/our-shopping-list-dev

if [ "$1" = "--logs" ]; then
  exec ssh -o BatchMode=yes "$HOST" "cd $DIR && docker compose logs -f --tail 20"
fi

rsync -az --delete -e "ssh -o BatchMode=yes" "$ROOT/src/" "$HOST:$DIR/project/src/"
echo "Synced src/ to $HOST:$DIR/project/src"
