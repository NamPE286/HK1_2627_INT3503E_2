#!/usr/bin/env bash
set -euo pipefail

SHA="${1:?Thieu git SHA}"
IMAGE="ghcr.io/${GITHUB_REPO:-student/flask-api}:${SHA}"
CONTAINER="flask-api"
PREV_IMAGE="$(docker inspect --format='{{.Config.Image}}' "$CONTAINER" 2>/dev/null || true)"

docker pull "$IMAGE"
docker rm -f "$CONTAINER" 2>/dev/null || true
docker run -d --name "$CONTAINER" -p 8000:8000 --restart unless-stopped "$IMAGE"

# Kiem tra readiness sau deploy, rollback neu fail
for _ in 1 2 3 4 5; do
    if curl -fsS http://127.0.0.1:8000/healthz >/dev/null; then
        echo "Deploy OK: $IMAGE"
        exit 0
    fi
    sleep 1
done

echo "Health check failed, rolling back..."
docker rm -f "$CONTAINER" 2>/dev/null || true
if [ -n "$PREV_IMAGE" ]; then
    docker run -d --name "$CONTAINER" -p 8000:8000 --restart unless-stopped "$PREV_IMAGE"
fi
exit 1
