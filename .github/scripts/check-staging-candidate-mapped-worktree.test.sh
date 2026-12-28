#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "$0")" && pwd)"
CHECKER="$SCRIPT_DIR/check-staging-candidate-mapped-worktree.sh"
TEMP_ROOT="$(mktemp -d)"
trap 'rm -rf -- "$TEMP_ROOT"' EXIT

fail() {
  echo "FAIL: $1"
  exit 1
}

make_fixture() {
  local name="$1"
  local root="$TEMP_ROOT/$name"
  local checkout="$root/candidate"
  local live="$root/live"
  local uploads="$checkout/back-end/public/uploads"
  local preserved="$checkout/back-end/public/uploads-preserved/20261228T140058Z-5774a6/uploads"

  mkdir -p "$uploads/products" "$live/back-end/public/uploads" "$checkout/back-end" "$checkout/front-end"
  git -C "$checkout" init -q
  git -C "$checkout" config user.email "staging-check@test.invalid"
  git -C "$checkout" config user.name "Staging Check"

  for index in $(seq -w 1 15); do
    printf 'tracked-%s\n' "$index" > "$uploads/products/tracked-$index.webp"
  done
  printf 'export default {};\n' > "$checkout/front-end/vite.config.js"
  git -C "$checkout" add back-end/public/uploads/products front-end/vite.config.js
  git -C "$checkout" commit -qm "seed tracked Candidate uploads and Vite config"

  for index in $(seq -w 16 30); do
    printf 'untracked-%s\n' "$index" > "$uploads/products/untracked-$index.webp"
  done
  mkdir -p "$(dirname "$preserved")"
  mv "$uploads" "$preserved"
  ln -s "$live/back-end/public/uploads" "$uploads"

  printf '%s\n' "$checkout" "$live"
}

readarray -t paths < <(make_fixture valid)
if ! bash "$CHECKER" "${paths[0]}" "${paths[1]}"; then
  fail "valid Candidate mapping was rejected."
fi

readarray -t ignored_paths < <(make_fixture ignored_preserved)
printf '/public/uploads-preserved/\\n' >> "${ignored_paths[0]}/back-end/.gitignore"
git -C "${ignored_paths[0]}" add back-end/.gitignore
git -C "${ignored_paths[0]}" commit -qm "ignore the preserved Candidate upload snapshot"
if ! bash "$CHECKER" "${ignored_paths[0]}" "${ignored_paths[1]}"; then
  fail "a fully ignored but intact 30-file Candidate preservation snapshot was rejected."
fi

readarray -t overlay_paths < <(make_fixture vite_overlay)
printf 'export const stagingBuild = true;\n' > "${overlay_paths[0]}/front-end/vite.config.js"
expected_vite_sha="$(git -C "${overlay_paths[0]}" hash-object -- "${overlay_paths[0]}/front-end/vite.config.js")"
if ! STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$expected_vite_sha" \
    bash "$CHECKER" "${overlay_paths[0]}" "${overlay_paths[1]}"; then
  fail "an exact GitHub-pinned Vite configuration overlay was rejected."
fi

readarray -t wrong_overlay_paths < <(make_fixture wrong_vite_overlay)
printf 'unapproved content\n' > "${wrong_overlay_paths[0]}/front-end/vite.config.js"
if STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="0000000000000000000000000000000000000000" \
    bash "$CHECKER" "${wrong_overlay_paths[0]}" "${wrong_overlay_paths[1]}" >/dev/null 2>&1; then
  fail "a Vite configuration overlay with the wrong Git blob SHA was accepted."
fi

readarray -t refresh_tmp_paths < <(make_fixture refresh_tmp)
printf 'export const stagingBuild = true;\\n' > "${refresh_tmp_paths[0]}/front-end/vite.config.js"
refresh_vite_sha="$(git -C "${refresh_tmp_paths[0]}" hash-object -- "${refresh_tmp_paths[0]}/front-end/vite.config.js")"
refresh_rel="front-end/.staging-refresh.a1B2c3"
mkdir -p "${refresh_tmp_paths[0]}/$refresh_rel/previous-dist/assets"
printf 'old index\\n' > "${refresh_tmp_paths[0]}/$refresh_rel/previous-dist/index.html"
printf 'old asset\\n' > "${refresh_tmp_paths[0]}/$refresh_rel/previous-dist/assets/app.js"
printf 'old config\\n' > "${refresh_tmp_paths[0]}/$refresh_rel/previous-vite.config.js"
if ! STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$refresh_vite_sha" \
     STAGING_EXPECT_CANDIDATE_REFRESH_TEMP="$refresh_rel" \
     bash "$CHECKER" "${refresh_tmp_paths[0]}" "${refresh_tmp_paths[1]}"; then
  fail "the exact protected refresh rollback directory was rejected."
fi
printf 'unexpected\\n' > "${refresh_tmp_paths[0]}/$refresh_rel/unexpected.txt"
if STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$refresh_vite_sha" \
     STAGING_EXPECT_CANDIDATE_REFRESH_TEMP="$refresh_rel" \
     bash "$CHECKER" "${refresh_tmp_paths[0]}" "${refresh_tmp_paths[1]}" >/dev/null 2>&1; then
  fail "unexpected content inside the Candidate refresh temp directory was accepted."
fi

readarray -t dirty_paths < <(make_fixture dirty)
printf 'unrelated change\n' >> "${dirty_paths[0]}/back-end/server.js"
if bash "$CHECKER" "${dirty_paths[0]}" "${dirty_paths[1]}" >/dev/null 2>&1; then
  fail "unrelated tracked source modification was accepted."
fi

readarray -t broken_paths < <(make_fixture broken)
rm -- "${broken_paths[0]}/back-end/public/uploads"
mkdir -p "${broken_paths[1]}/back-end/public/uploads-other"
ln -s "${broken_paths[1]}/back-end/public/uploads-other" "${broken_paths[0]}/back-end/public/uploads"
if bash "$CHECKER" "${broken_paths[0]}" "${broken_paths[1]}" >/dev/null 2>&1; then
  fail "a Candidate uploads symlink to the wrong target was accepted."
fi

echo "PASS: mapped Candidate worktree classification and fail-closed cases."
