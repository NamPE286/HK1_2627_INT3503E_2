#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_JOINED="$(mktemp "${TMPDIR:-/tmp}/soanluat-joined.XXXXXX.yaml")"
trap 'rm -f "$TMP_JOINED"' EXIT

npx --yes @redocly/cli join \
    --without-x-tag-groups \
    "$SCRIPT_DIR/services/gateway-system/openapi.yaml" \
    "$SCRIPT_DIR/services/identity-workspace/openapi.yaml" \
    "$SCRIPT_DIR/services/drafting-catalog/openapi.yaml" \
    "$SCRIPT_DIR/services/knowledge-graph/openapi.yaml" \
    "$SCRIPT_DIR/services/legal-analysis/openapi.yaml" \
    -o "$TMP_JOINED"

npx --yes @redocly/cli bundle \
    "$TMP_JOINED" \
    --config "$SCRIPT_DIR/redocly.yaml" \
    --remove-unused-components \
    -o "$SCRIPT_DIR/openapi.yaml"

echo "Generated $SCRIPT_DIR/openapi.yaml"
