#!/usr/bin/env bash
set -Eeuo pipefail

CHECKOUT="$(readlink -f -- "${1:?Candidate checkout path is required}")"
LIVE_ROOT="$(readlink -f -- "${2:?Live Staging root is required}")"
CANDIDATE_UPLOADS="$CHECKOUT/back-end/public/uploads"
LIVE_UPLOADS="$LIVE_ROOT/back-end/public/uploads"
PRESERVED_ROOT="$CHECKOUT/back-end/public/uploads-preserved"

fail() {
  echo "CANDIDATE_MAPPED_WORKTREE=FAIL; $1"
  exit 1
}

[[ -d "$CHECKOUT" && -d "$LIVE_ROOT" ]] || fail "required Staging roots are missing."
[[ -L "$CANDIDATE_UPLOADS" ]] || fail "Candidate uploads is not the expected symlink."
[[ "$(readlink -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] || fail "Candidate uploads symlink target is unexpected."
[[ "$(readlink -f -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] || fail "Candidate uploads do not resolve to the Live Staging store."
[[ -d "$LIVE_UPLOADS" && ! -L "$LIVE_UPLOADS" ]] || fail "Live uploads is not a real directory."
[[ -d "$PRESERVED_ROOT" && ! -L "$PRESERVED_ROOT" ]] || fail "Candidate preservation root is missing or unsafe."

mapfile -t top_entries < <(find "$PRESERVED_ROOT" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort)
(( ${#top_entries[@]} == 1 )) || fail "expected exactly one preserved Candidate snapshot."
run_id="${top_entries[0]}"
[[ "$run_id" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}$ ]] || fail "preserved Candidate snapshot name is invalid."

run_directory="$PRESERVED_ROOT/$run_id"
preserved_uploads="$run_directory/uploads"
[[ -d "$run_directory" && ! -L "$run_directory" ]] || fail "preserved Candidate run directory is unsafe."
[[ -d "$preserved_uploads" && ! -L "$preserved_uploads" ]] || fail "preserved Candidate uploads directory is missing."

if find "$preserved_uploads" -type l -print -quit | grep -q .; then
  fail "preserved Candidate uploads contain a symbolic link."
fi
preserved_file_count="$(find "$preserved_uploads" -type f -printf '.' | wc -c | tr -d '[:space:]')"
[[ "$preserved_file_count" == "30" ]] || fail "preserved Candidate snapshot does not contain exactly 30 files."

status="$(git -C "$CHECKOUT" status --porcelain --untracked-files=all)"
[[ -n "$status" ]] || fail "mapped Candidate worktree does not expose its expected path records."

expected_vite_config_sha="${STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA:-}"
if [[ -n "$expected_vite_config_sha" && ! "$expected_vite_config_sha" =~ ^[0-9a-f]{40}$ ]]; then
  fail "the expected GitHub Vite configuration blob SHA is invalid."
fi
expected_refresh_temp="${STAGING_EXPECT_CANDIDATE_REFRESH_TEMP:-}"
if [[ -n "$expected_refresh_temp" ]]; then
  [[ "$expected_refresh_temp" =~ ^front-end/\.staging-refresh\.[A-Za-z0-9]+$ ]] ||
    fail "the expected temporary Candidate refresh path is invalid."
  refresh_root="$CHECKOUT/$expected_refresh_temp"
  [[ -d "$refresh_root" && ! -L "$refresh_root" ]] ||
    fail "the expected Candidate refresh rollback directory is missing or symbolic."
  mapfile -t refresh_entries < <(find "$refresh_root" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort)
  [[ "${#refresh_entries[@]}" -eq 2 &&
     "${refresh_entries[0]}" == "previous-dist" &&
     "${refresh_entries[1]}" == "previous-vite.config.js" ]] ||
    fail "the Candidate refresh rollback directory has unexpected contents."
  [[ -d "$refresh_root/previous-dist" && ! -L "$refresh_root/previous-dist" ]] ||
    fail "the preserved previous dist path is unsafe."
  [[ -f "$refresh_root/previous-vite.config.js" && ! -L "$refresh_root/previous-vite.config.js" ]] ||
    fail "the preserved previous Vite config path is unsafe."
  if find "$refresh_root/previous-dist" -type l -print -quit | grep -q .; then
    fail "the preserved previous dist contains a symbolic link."
  fi
fi

saw_candidate_symlink=false
preserved_status_count=0
tracked_upload_deletions=0
saw_vite_config_overlay=false

while IFS= read -r line; do
  [[ -n "$line" ]] || continue
  record_status="${line:0:2}"
  record_path="${line:3}"

  case "$record_status" in
    " D"|"D ")
      [[ "$record_path" == back-end/public/uploads/* ]] || fail "tracked changes exist outside the Candidate uploads directory."
      relative_path="${record_path#back-end/public/uploads/}"
      [[ -f "$preserved_uploads/$relative_path" && ! -L "$preserved_uploads/$relative_path" ]] || fail "a tracked Candidate upload deletion is not present in the preserved snapshot."
      tracked_upload_deletions=$((tracked_upload_deletions + 1))
      ;;
    " M")
      if [[ "$record_path" == "front-end/vite.config.js" ]]; then
        [[ "$expected_vite_config_sha" =~ ^[0-9a-f]{40}$ ]] ||
          fail "a Vite configuration overlay exists without an exact GitHub blob pin."
        [[ -f "$CHECKOUT/front-end/vite.config.js" && ! -L "$CHECKOUT/front-end/vite.config.js" ]] ||
          fail "the Candidate Vite configuration overlay is not a regular file."
        actual_vite_config_sha="$(git -C "$CHECKOUT" hash-object -- "$CHECKOUT/front-end/vite.config.js")"
        [[ "$actual_vite_config_sha" == "$expected_vite_config_sha" ]] ||
          fail "the Candidate Vite configuration overlay does not match the exact GitHub blob."
        saw_vite_config_overlay=true
      else
        fail "tracked source modifications exist outside the explicitly pinned Vite configuration overlay."
      fi
      ;;
    "??")
      if [[ "$record_path" == "back-end/public/uploads" ]]; then
        [[ -L "$CANDIDATE_UPLOADS" ]] || fail "Git reports an untracked Candidate upload path that is not a symlink."
        saw_candidate_symlink=true
      elif [[ "$record_path" == "front-end/.env.staging" ]]; then
        [[ -f "$CHECKOUT/front-end/.env.staging" && ! -L "$CHECKOUT/front-end/.env.staging" ]] || fail "generated Staging environment file is not a regular file."
      elif [[ -n "$expected_refresh_temp" && "$record_path" == "$expected_refresh_temp/previous-vite.config.js" ]]; then
        [[ -f "$CHECKOUT/$record_path" && ! -L "$CHECKOUT/$record_path" ]] ||
          fail "the previous Vite config in the approved refresh temp directory is unsafe."
      elif [[ -n "$expected_refresh_temp" && "$record_path" == "$expected_refresh_temp/previous-dist/"* ]]; then
        relative_path="${record_path#"$expected_refresh_temp/previous-dist/"}"
        [[ -n "$relative_path" && ( -f "$CHECKOUT/$record_path" || -d "$CHECKOUT/$record_path" ) ]] ||
          fail "an unrecognized path exists inside the approved previous-dist snapshot."
        [[ ! -L "$CHECKOUT/$record_path" ]] ||
          fail "the approved previous-dist snapshot contains a symbolic path."
      else
        preserved_prefix="back-end/public/uploads-preserved/$run_id/uploads/"
        [[ "$record_path" == "$preserved_prefix"* ]] || fail "untracked files exist outside the expected preserved Candidate snapshot."
        relative_path="${record_path#"$preserved_prefix"}"
        [[ -n "$relative_path" && ( -f "$preserved_uploads/$relative_path" || -d "$preserved_uploads/$relative_path" ) ]] || fail "Git reports an unrecognized preserved Candidate path."
        [[ ! -L "$preserved_uploads/$relative_path" ]] || fail "preserved Candidate path is a symbolic link."
        preserved_status_count=$((preserved_status_count + 1))
      fi
      ;;
    *)
      fail "tracked source modifications or unexpected Git states were detected."
      ;;
  esac
done <<< "$status"

[[ "$saw_candidate_symlink" == "true" ]] || fail "Git status does not contain the expected Candidate uploads symlink."
[[ "$preserved_status_count" == "0" || "$preserved_status_count" == "$preserved_file_count" ]] || fail "Git status exposes only part of the preserved Candidate snapshot; check for partial ignore rules."

if [[ "$saw_vite_config_overlay" == "true" ]]; then
  echo "CANDIDATE_MAPPED_WORKTREE=PASS; only the validated Live uploads symlink, preserved 30-file source, optional Staging env file, and exact GitHub-pinned Vite config overlay are present."
else
  echo "CANDIDATE_MAPPED_WORKTREE=PASS; only the validated Live uploads symlink, its preserved 30-file source, and the optional generated Staging env file are present."
fi
