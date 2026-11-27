#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Checks which options come back after a reinstall. Needs jq.
set -euo pipefail

cd "$(dirname "$0")/.."

restore() {
    jq -cS -s -f pacer/rootfs/app/scripts/restore-options.jq \
        <(echo "$1") <(echo "$2") pacer/config.json
}

expect() {
    local name=$1 key=$2 want=$3 got
    got=$(jq -r --arg k "${key}" '.[$k]' <<<"${RESTORED}")
    [ "${got}" = "${want}" ] || { echo "FAIL ${name}: ${key} = ${got}, want ${want}"; exit 1; }
}

DEFAULTS=$(jq -c '.options' pacer/config.json)
SAVED=$(jq -c '. + {ai_backend: "openrouter", ai_api_key: "sk-old", ai_model: "x/y",
    user_timezone: "Europe/Berlin", sync_interval_minutes: 30,
    ha_events_enabled: false, removed_option: "gone"}' <<<"${DEFAULTS}")

# An untouched fresh install gets everything back, also where the default
# is not empty.
RESTORED=$(restore "${DEFAULTS}" "${SAVED}")
expect "fresh install" ai_backend openrouter
expect "fresh install" ai_api_key sk-old
expect "fresh install" ai_model x/y
expect "fresh install" user_timezone Europe/Berlin
expect "fresh install" sync_interval_minutes 30
expect "fresh install" ha_events_enabled false
# An option the add-on no longer has stays out.
expect "fresh install" removed_option null

# What was typed in before the first start wins over the copy.
TYPED=$(jq -c '. + {ai_api_key: "sk-new", user_timezone: "Europe/Oslo"}' <<<"${DEFAULTS}")
RESTORED=$(restore "${TYPED}" "${SAVED}")
expect "typed first" ai_api_key sk-new
expect "typed first" user_timezone Europe/Oslo
expect "typed first" ai_backend openrouter

# An option added since the copy was written keeps its default.
OLD_COPY=$(jq -c 'del(.ai_reasoning)' <<<"${SAVED}")
RESTORED=$(restore "${DEFAULTS}" "${OLD_COPY}")
expect "older copy" ai_reasoning off

echo "restore-options: ok"
