#!/bin/bash
set -euo pipefail
: "${RUNNER_TEMP:?}" "${GH_TOKEN:?}"
repo=fedintsevqq/snoring-app
sha=d713811d5998735d54426d14d5b99badd7d842f4
run=52214705221
artifact=18018371568
digest=89f245e045abfdcdddc1b4ba85dd4999ac7f6891a22efd35464317757f15d243
root="$RUNNER_TEMP/ios-native-proof"
mkdir -p "$root/evidence"
jq -e --arg sha "$sha" --arg digest "$digest" --argjson run "$run" --argjson artifact "$artifact" '.candidateSHA == $sha and .sourceRun == $run and .artifactID == $artifact and .archiveSHA256 == $digest and .purpose == "synthetic native keyboard/status retest only"' tests/ios/hosted/trigger-d713811.json >/dev/null
gh api "repos/$repo/actions/runs/$run" | jq -e --arg sha "$sha" --argjson run "$run" 'select(.id == $run and .head_sha == $sha and .head_branch == "feat/mobile-local" and .path == ".github/workflows/mobile-ci.yml" and .status == "completed" and .conclusion == "success") | {id,head_sha,head_branch,path,status,conclusion}' > "$root/evidence/source-run.json"
gh api "repos/$repo/actions/artifacts/$artifact" | jq -e --arg sha "$sha" --arg digest "sha256:$digest" --argjson run "$run" --argjson artifact "$artifact" 'select(.id == $artifact and .name == "ios-arm64-unsigned-simulator" and .expired == false and .digest == $digest and .workflow_run.id == $run and .workflow_run.head_sha == $sha) | {id,name,digest,size_in_bytes,workflow_run}' > "$root/evidence/source-artifact.json"
gh api "repos/$repo/actions/artifacts/$artifact/zip" > "$root/artifact.zip"
printf '%s  %s\n' "$digest" "$root/artifact.zip" | shasum -a 256 -c -
python3 tests/ios/hosted/fixture.py validate-archive "$root/artifact.zip" outer
unzip -q "$root/artifact.zip" -d "$root/archive"
python3 tests/ios/hosted/fixture.py validate-archive "$root/archive/xrapanet-ios-simulator.zip" inner
mkdir "$root/app"
ditto -x -k "$root/archive/xrapanet-ios-simulator.zip" "$root/app"
