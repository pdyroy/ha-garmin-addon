#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Local build and test script for Pacer HA addon
#
# Usage:
#   ./scripts/build-local.sh          # Build the addon image
#   ./scripts/build-local.sh --run    # Build and run locally
#   ./scripts/build-local.sh --clean  # Remove built images

set -euo pipefail

ADDON_DIR="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE_NAME="pacer-addon-local"
ARCH="amd64"

RED='\033[0;31m'
GRN='\033[0;32m'
CYN='\033[0;36m'
RST='\033[0m'

log() { echo -e "${CYN}▸${RST} $1"; }
ok()  { echo -e "${GRN}✓${RST} $1"; }
err() { echo -e "${RED}✗${RST} $1"; }

if [ "${1:-}" = "--clean" ]; then
    log "Removing local addon image..."
    docker rmi "${IMAGE_NAME}" 2>/dev/null || true
    ok "Cleaned."
    exit 0
fi

# ─── Build the Docker image ──────────────────────────────────────────────────
# The add-on folder is the build context and carries the app source under
# pacer/app/, exactly as Home Assistant builds it.
read -r BUILD_FROM VERSION < <(python3 -c "
import json
b = json.load(open('${ADDON_DIR}/pacer/build.json'))
c = json.load(open('${ADDON_DIR}/pacer/config.json'))
print(b['build_from']['${ARCH}'], c['version'])")

log "Building addon image v${VERSION} (${ARCH})..."
log "  BUILD_FROM: ${BUILD_FROM}"

docker build \
    --build-arg "BUILD_FROM=${BUILD_FROM}" \
    --build-arg "BUILD_ARCH=${ARCH}" \
    --build-arg "BUILD_VERSION=${VERSION}" \
    -t "${IMAGE_NAME}" \
    -f "${ADDON_DIR}/pacer/Dockerfile" \
    "${ADDON_DIR}/pacer"

ok "Image built: ${IMAGE_NAME}"

# ─── Step 3: Optionally run it ────────────────────────────────────────────────
if [ "${1:-}" = "--run" ]; then
    log "Starting addon container on port 3100..."
    mkdir -p "${ADDON_DIR}/.local-data"

    docker run --rm -it \
        --name ha-garmin-addon-test \
        -p 3100:3000 \
        -v "${ADDON_DIR}/.local-data:/data" \
        -e "SUPERVISOR_TOKEN=" \
        -e "AI_BACKEND=none" \
        -e "GARMIN_EMAIL=" \
        -e "GARMIN_PASSWORD=" \
        -e "NODE_ENV=production" \
        -e "AUTH_SECRET=local-test-secret" \
        -e "AUTH_DISCORD_ID=unused" \
        -e "AUTH_DISCORD_SECRET=unused" \
        `# Outside Home Assistant there is no Supervisor to authenticate` \
        `# against: open the proxy to any peer and let the app fall back to` \
        `# the single seed user. Never set these two in the add-on itself.` \
        -e "DEV_BYPASS_AUTH=true" \
        -e "INGRESS_TRUSTED_PEERS=any" \
        "${IMAGE_NAME}"
fi

echo ""
log "Image size:"
docker images "${IMAGE_NAME}" --format "  {{.Size}}"
echo ""
ok "Done! To test: ./scripts/build-local.sh --run → http://localhost:3100"
