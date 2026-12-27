#!/usr/bin/env bash
# Hosted Ubuntu only. Never change a user's machine audio configuration.
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || "${CI:-}" != true ||
      "${RUNNER_OS:-}" != Linux || "${RUNNER_ENVIRONMENT:-}" != github-hosted ||
      "${GITHUB_WORKFLOW:-}" != "Responsive browser QA (cross-OS)" ||
      "${GITHUB_EVENT_NAME:-}" != workflow_dispatch ||
      ! "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ || "$(uname -s)" != Linux ||
      "$(id -u)" == 0 ]]; then
  echo "Refusing audio backend setup outside the hosted Linux QA workflow" >&2
  exit 1
fi
[[ -d "${RUNNER_TEMP:-}" && -d "${GITHUB_WORKSPACE:-}" ]]
[[ "$(realpath "$PWD")" == "$(realpath "$GITHUB_WORKSPACE")" ]]
[[ -n "${PLAYWRIGHT_MODULE:-}" ]]
umask 077
private="$(mktemp -d "$RUNNER_TEMP/xrapa-ci-pulse.XXXXXX")"
# Reject unexpected paths before using them in Pulse config or cleanup.
[[ "$(realpath "$private")" == "$(realpath "$RUNNER_TEMP")"/xrapa-ci-pulse.* &&
   "$private" =~ ^/[a-zA-Z0-9_./-]+$ && "${#private}" -lt 100 ]]
pulse_pid=""
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ -n "$pulse_pid" ]]; then
    if kill -0 "$pulse_pid" 2>/dev/null; then kill "$pulse_pid" 2>/dev/null || :; fi
    wait "$pulse_pid" 2>/dev/null || :
  fi
  # Only the exact fresh directory created by this hosted job; no system data.
  if [[ -d "$private" && ! -L "$private" &&
        "$(realpath "$private")" == "$(realpath "$RUNNER_TEMP")"/xrapa-ci-pulse.* ]]; then
    rm -rf -- "$private"
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p .qa/responsive-matrix/audio-backend-probe
printf 'autospawn = no\n' > "$private/probe-client.conf"

snapshot_backend() {
  local stage="$1" available=false reachable=false server_type=unavailable sink_count=0 null_sink=false
  local info="" sinks=""
  if command -v pactl >/dev/null 2>&1; then
    available=true
    # Diagnostic only: do not autospawn a daemon from pactl itself.
    if info="$(LC_ALL=C PULSE_CLIENTCONFIG="$private/probe-client.conf" timeout 3s pactl info 2>/dev/null)"; then
      reachable=true
      case "$info" in
        *PipeWire*) server_type=pipewire ;;
        *pulseaudio*|*PulseAudio*) server_type=pulseaudio ;;
        *) server_type=other ;;
      esac
      if sinks="$(LC_ALL=C PULSE_CLIENTCONFIG="$private/probe-client.conf" timeout 3s pactl list short sinks 2>/dev/null)"; then
        sink_count="$(printf '%s\n' "$sinks" | awk 'NF { n++ } END { print n+0 }')"
        if printf '%s\n' "$sinks" | awk '$2=="xrapa_ci_null" { found=1 } END { exit !found }'; then null_sink=true; fi
      fi
    fi
  fi
  mkdir -p ".qa/responsive-matrix/audio-backend-probe/$stage"
  # Fixed enum/booleans/count only: no server addresses, socket paths, or device IDs.
  printf '{"pactlAvailable":%s,"serverReachable":%s,"serverType":"%s","sinkCount":%s,"expectedNullSinkPresent":%s}\n' \
    "$available" "$reachable" "$server_type" "$sink_count" "$null_sink" \
    > ".qa/responsive-matrix/audio-backend-probe/$stage/backend.json"
}

# Genuine baseline before any audio setup. Only a resume/clock failure is
# eligible for the null-sink experiment; browser launch and other failures
# are hard errors, never papered over by installing audio packages.
if node tests/responsive/audio-backend-probe.mjs baseline; then
  snapshot_backend baseline
  echo "Silent Firefox audio preflight passed without setup."
else
  probe_status=$?
  snapshot_backend baseline
  if [[ "$probe_status" != 10 ]]; then exit "$probe_status"; fi
  echo "Firefox resume/clock blocked. Trying isolated hosted-job null sink."
  if ! command -v pulseaudio >/dev/null 2>&1 || ! command -v pactl >/dev/null 2>&1; then
    sudo apt-get update -qq
    sudo apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils
  fi
  mkdir -m 700 "$private/runtime" "$private/state"
  head -c 256 /dev/urandom > "$private/cookie"
  chmod 600 "$private/cookie"
  export PULSE_RUNTIME_PATH="$private/runtime"
  export PULSE_STATE_PATH="$private/state"
  export PULSE_SERVER="unix:$private/native"
  export PULSE_COOKIE="$private/cookie"
  export PULSE_SINK=xrapa_ci_null
  export PULSE_CLIENTCONFIG="$private/probe-client.conf"
  cat > "$private/qa.pa" <<EOF
load-module module-native-protocol-unix socket=$private/native auth-cookie=$private/cookie auth-anonymous=0
load-module module-null-sink sink_name=xrapa_ci_null rate=48000 channels=2
set-default-sink xrapa_ci_null
EOF
  # A separate daemon, not system/default session; no ALSA or physical device module.
  pulseaudio --daemonize=no --use-pid-file=no --exit-idle-time=-1 \
    --realtime=no --high-priority=no --log-target=stderr -n -F "$private/qa.pa" \
    > "$private/daemon.log" 2>&1 &
  pulse_pid=$!
  ready=false
  deadline=$((SECONDS + 10))
  while (( SECONDS < deadline )); do
    if ! kill -0 "$pulse_pid" 2>/dev/null; then break; fi
    if [[ -S "$private/native" ]] &&
       [[ "$(LC_ALL=C timeout 1s pactl get-default-sink 2>/dev/null)" == xrapa_ci_null ]] &&
       LC_ALL=C timeout 1s pactl list short sinks 2>/dev/null | awk '$2=="xrapa_ci_null" { n++ } END { exit n!=1 }'; then
      ready=true
      break
    fi
    sleep 0.25
  done
  snapshot_backend private-sink
  if [[ "$ready" != true ]]; then
    echo "Private PulseAudio null sink did not become ready; QA failed." >&2
    exit 1
  fi
  # Same real probe, hard failure if still blocked. No relaxed app assertion.
  node tests/responsive/audio-backend-probe.mjs private-sink
fi

# Full existing QA gate unchanged, same job/server/sink lifetime.
node tests/responsive/matrix.mjs --engine chrome,webkit,firefox
