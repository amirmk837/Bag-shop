#!/usr/bin/env python3
"""Root-only, Staging-only web release pointer switch with Nginx rollback."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

RELEASES_ROOT = Path("/var/www/persoona-staging-releases")
WEB_CURRENT = Path("/var/www/persoona-staging-web-current")
API_CURRENT = Path("/var/www/persoona-staging-api-current")
LIVE_DIST = Path("/var/www/persoona-staging/front-end/dist")
LIVE_UPLOADS = Path("/var/www/persoona-staging/back-end/public/uploads")
CONFIG = Path("/etc/nginx/conf.d/persoona-staging.conf")
NGINX = Path("/usr/sbin/nginx")
SYSTEMCTL = Path("/usr/bin/systemctl")
CURL = Path("/usr/bin/curl")
SNAPSHOT_ROOT = Path("/var/backups/persoona-staging-release-switch/web")
SERVER_NAME = "staging.persoona.ir"
API_SERVER_NAME = "staging-api.persoona.ir"
SNAPSHOT_ID_RE = re.compile(r"^[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}$")
SHA_RE = re.compile(r"^[0-9a-f]{40}$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
NGINX_PARSER_PATH = Path(__file__).with_name("nginx-staging-root.py")


def fail(message: str) -> None:
    raise RuntimeError(message)


def load_nginx_parser():
    spec = importlib.util.spec_from_file_location("persoona_nginx_staging_root", NGINX_PARSER_PATH)
    if spec is None or spec.loader is None:
        fail("The pinned Staging Nginx parser is unavailable.")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def assert_read_only_tree(release_root: Path, live_upload_root: Path):
    visited = 0

    def visit(current: Path, relative: Path):
        nonlocal visited
        visited += 1
        if visited > 300000:
            fail("Staging release tree exceeds the approved entry-count limit.")
        info = current.lstat()
        if stat.S_ISLNK(info.st_mode):
            if relative == Path("back-end/public/uploads"):
                if current.resolve(strict=True) != live_upload_root.resolve(strict=True):
                    fail("Release uploads symlink does not target the exact persistent Staging storage.")
                return
            target = current.resolve(strict=True)
            try:
                target.relative_to(release_root.resolve(strict=True))
            except ValueError:
                fail("Immutable release contains a symbolic link that escapes its versioned directory.")
            return
        if stat.S_ISDIR(info.st_mode):
            if stat.S_IMODE(info.st_mode) & 0o222:
                fail("Immutable Staging release contains a writable directory.")
            with os.scandir(current) as entries:
                for entry in entries:
                    visit(current / entry.name, relative / entry.name)
            return
        if stat.S_ISREG(info.st_mode):
            if stat.S_IMODE(info.st_mode) & 0o222:
                fail("Immutable Staging release contains a writable regular file.")
            return
        fail("Immutable Staging release contains an unsupported filesystem object.")

    visit(release_root, Path("."))
    uploads_link = release_root / "back-end" / "public" / "uploads"
    if not uploads_link.is_symlink():
        fail("Immutable release is missing the persistent Staging uploads symlink.")
    return visited


def resolve_release(sha: str, releases_root: Path = RELEASES_ROOT, live_upload_root: Path = LIVE_UPLOADS):
    if not SHA_RE.fullmatch(sha or ""):
        fail("Web release switch requires a full 40-character commit SHA.")
    release_root = releases_root / sha
    backend_root = release_root / "back-end"
    frontend_root = release_root / "front-end"
    dist_root = frontend_root / "dist"
    for item, label in [
        (release_root, "Staging release root"),
        (backend_root, "Staging release backend"),
        (frontend_root, "Staging release frontend"),
        (dist_root, "Staging release frontend build"),
    ]:
        st = item.lstat()
        if not stat.S_ISDIR(st.st_mode) or stat.S_ISLNK(st.st_mode):
            fail(label + " is not a real release directory.")
        if item.resolve(strict=True) != item:
            fail(label + " resolves outside the exact release path.")
        if st.st_mode & 0o222:
            fail(label + " is not sealed read-only.")
    marker_path = release_root / ".persoona-release.json"
    build_path = dist_root / "persoona-staging-build.json"
    for item, label, max_size in [
        (marker_path, "Release marker", 64 * 1024),
        (build_path, "Frontend build marker", 64 * 1024),
    ]:
        st = item.lstat()
        if not stat.S_ISREG(st.st_mode) or stat.S_ISLNK(st.st_mode) or st.st_size > max_size:
            fail(label + " is missing or unsafe.")
        if st.st_mode & 0o222:
            fail(label + " is not read-only.")
    assert_read_only_tree(release_root, live_upload_root)
    marker = json.loads(marker_path.read_text(encoding="utf-8"))
    build = json.loads(build_path.read_text(encoding="utf-8"))
    if (
        marker.get("version") != 1
        or marker.get("status") != "PREPARED"
        or marker.get("immutable") is not True
        or marker.get("sourceCommit") != sha
        or marker.get("releaseRoot") != str(release_root)
        or marker.get("databaseName") != "persoona_staging"
        or marker.get("frontend", {}).get("paymentFlowReady") is not True
        or marker.get("frontend", {}).get("serverLivePaymentsAllowed") is not False
        or not re.fullmatch(r"[0-9a-f]{64}", marker.get("sourceBundleSha256", ""))
        or build.get("schemaVersion") != 1
        or build.get("environment") != "STAGING"
        or build.get("sourceCommit") != sha
        or build.get("siteOrigin") != "https://staging.persoona.ir"
        or build.get("apiOrigin") != "https://staging-api.persoona.ir/api"
        or build.get("paymentFlowReady") is not True
        or build.get("serverLivePaymentsAllowed") is not False
        or build.get("viteConfigBlobSha") != marker.get("frontend", {}).get("viteConfigBlobSha")
    ):
        fail("Release/build metadata is not the exact immutable Staging Sandbox release.")
    index_path = dist_root / "index.html"
    index_stat = index_path.lstat()
    if not stat.S_ISREG(index_stat.st_mode) or stat.S_ISLNK(index_stat.st_mode):
        fail("Immutable release index.html is missing or unsafe.")
    return {
        "sha": sha,
        "releaseRoot": release_root,
        "backendRoot": backend_root,
        "distRoot": dist_root,
        "indexSha256": hash_file(index_path),
        "indexSizeBytes": index_stat.st_size,
        "build": build,
    }


def hash_file(file_path: Path) -> str:
    digest = hashlib.sha256()
    with file_path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_pointer(pointer: Path, releases_root: Path):
    try:
        info = pointer.lstat()
    except FileNotFoundError:
        return {"exists": False, "target": None, "sha": None}
    if not stat.S_ISLNK(info.st_mode):
        fail("Staging web current pointer exists but is not a symbolic link.")
    raw = os.readlink(pointer)
    target = Path(os.path.abspath(pointer.parent / raw))
    if not target.is_dir() or target.resolve(strict=True) != target:
        fail("Staging web current pointer is broken or redirected.")
    try:
        relative = target.relative_to(releases_root)
    except ValueError:
        fail("Staging web current pointer targets a path outside immutable releases.")
    if len(relative.parts) != 3 or not SHA_RE.fullmatch(relative.parts[0]) or relative.parts[1:] != ("front-end", "dist"):
        fail("Staging web current pointer does not target a SHA-pinned frontend build.")
    return {"exists": True, "target": target, "sha": relative.parts[0]}


def inspect_root(content: str, web_current: Path, live_dist: Path = LIVE_DIST):
    parser = load_nginx_parser()
    return parser.inspect_config(content, str(web_current), str(live_dist))


def transform_root(content: str, web_current: Path, live_dist: Path = LIVE_DIST):
    parser = load_nginx_parser()
    return parser.transform_config(content, str(web_current), str(web_current), str(live_dist))


def atomic_symlink(pointer: Path, target: Path):
    temporary = pointer.with_name(".persoona-web-current-" + os.urandom(8).hex())
    try:
        os.symlink(str(target), temporary, target_is_directory=True)
        os.replace(temporary, pointer)
        directory_fd = os.open(str(pointer.parent), os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass


def atomic_write_config(content: str, config: Path):
    before = config.lstat()
    if not stat.S_ISREG(before.st_mode) or stat.S_ISLNK(before.st_mode):
        fail("Pinned Staging Nginx config is not a regular file.")
    fd, temporary = tempfile.mkstemp(prefix=".persoona-staging-release-", dir=str(config.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as output:
            output.write(content)
            output.flush()
            os.fsync(output.fileno())
        os.chmod(temporary, stat.S_IMODE(before.st_mode))
        os.chown(temporary, before.st_uid, before.st_gid)
        os.replace(temporary, config)
        directory_fd = os.open(str(config.parent), os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass


def run_command(command, args, timeout=30):
    result = subprocess.run(
        [str(command), *[str(arg) for arg in args]],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
        check=False,
    )
    if result.returncode != 0:
        fail("A fixed-path Staging web switch command failed; command output was withheld.")
    return result.stdout.strip()


def verify_effective_nginx(config: Path, nginx: Path = NGINX, runner=run_command,
                           web_current: Path = WEB_CURRENT, live_dist: Path = LIVE_DIST):
    """Validate the selected TLS vhost in the complete effective nginx -T dump."""
    dump = runner(nginx, ["-T"], timeout=30)
    marker = "# configuration file " + str(config) + ":"
    if dump.count(marker) != 1:
        fail("The pinned Staging Nginx config is missing or duplicated in the effective configuration.")
    parser = load_nginx_parser()
    try:
        configured_state, _, configured_root = parser.inspect_config(
            config.read_text(encoding="utf-8"), str(web_current), str(live_dist)
        )
        effective_state, _, effective_root = parser.inspect_config(
            dump, str(web_current), str(live_dist)
        )
    except ValueError as error:
        fail("Staging effective Nginx vhost validation failed: " + str(error))
    if (effective_state, effective_root) != (configured_state, configured_root):
        fail(
            "Effective Nginx TLS vhost does not match the pinned Staging config; "
            + "configured_root_state=" + configured_state
            + "; effective_root_state=" + effective_state
            + "; configured_root=" + configured_root
            + "; effective_root=" + effective_root + "."
        )
    runner(nginx, ["-t"], timeout=30)
    return {"status": "PASS", "rootState": effective_state, "root": effective_root}

 
def inspect_effective_location_overrides(content: str, web_current: Path, live_dist: Path):
    """Return only routing-relevant directives nested inside the exact Staging TLS vhost."""
    parser = load_nginx_parser()
    try:
        parser.inspect_config(content, str(web_current), str(live_dist))
        blocks = parser.find_server_blocks(content.splitlines(keepends=True))
    except ValueError as error:
        fail("Staging effective route inspection failed: " + str(error))

    selected = []
    for block in blocks:
        directives = parser.top_level_directives(block)
        names = [value.split() for name, value, _ in directives if name == "server_name"]
        if not any("staging.persoona.ir" in values for values in names):
            continue
        listen_values = [value.split() for name, value, _ in directives if name == "listen"]
        tls_443 = any(
            any(re.fullmatch(r"(?:\[[^\]]+\]:)?443", token) for token in values)
            and "ssl" in values for values in listen_values
        )
        if tls_443:
            selected.append(block)
    if len(selected) != 1:
        fail("Exactly one Staging TLS vhost is required for route inspection.")

    overrides = []
    location_stack = []
    relevant = {
        "root", "alias", "try_files", "index",
        "proxy_pass", "fastcgi_pass", "uwsgi_pass", "scgi_pass",
        "rewrite", "error_page",
    }
    redact_value = {"proxy_pass", "fastcgi_pass", "uwsgi_pass", "scgi_pass", "rewrite", "error_page"}
    for _, line, relative_depth in selected[0]:
        code = parser.strip_comment(line).strip()
        while location_stack and relative_depth <= location_stack[-1][0]:
            location_stack.pop()

        location_match = re.match(r"^location\s+(.+?)\s*\{", code)
        if location_match:
            location_stack.append((relative_depth, re.sub(r"\s+", " ", location_match.group(1).strip())))
            continue
        if not location_stack:
            continue

        directive_match = re.match(
            r"^(" + "|".join(sorted(relevant)) + r")\b\s*(.*?)\s*;\s*$",
            code,
        )
        if not directive_match:
            continue
        directive, value = directive_match.groups()
        overrides.append({
            "location": location_stack[-1][1],
            "directive": directive,
            "value": "<configured>" if directive in redact_value else value.strip(),
        })

    return {
        "status": "PARSED",
        "locationCount": len({item["location"] for item in overrides}),
        "overrides": overrides,
    }


def inspect_nginx_file_serving_policy(content: str, web_current: Path, live_dist: Path):
    """Report effective shared HTTP and exact Staging vhost file-serving/cache directives."""
    parser = load_nginx_parser()
    try:
        parser.inspect_config(content, str(web_current), str(live_dist))
        blocks = parser.find_server_blocks(content.splitlines(keepends=True))
    except ValueError as error:
        fail("Staging Nginx file-serving policy inspection failed: " + str(error))

    selected = []
    for block in blocks:
        directives = parser.top_level_directives(block)
        names = [value.split() for name, value, _ in directives if name == "server_name"]
        if not any("staging.persoona.ir" in values for values in names):
            continue
        listen_values = [value.split() for name, value, _ in directives if name == "listen"]
        tls_443 = any(
            any(re.fullmatch(r"(?:\[[^\]]+\]:)?443", token) for token in values)
            and "ssl" in values for values in listen_values
        )
        if tls_443:
            selected.append(block)
    if len(selected) != 1:
        fail("Exactly one Staging TLS vhost is required for file-serving policy inspection.")

    relevant = {
        "open_file_cache", "open_file_cache_valid", "open_file_cache_min_uses",
        "open_file_cache_errors", "sendfile", "sendfile_max_chunk", "aio",
        "directio", "directio_alignment", "disable_symlinks", "etag",
        "if_modified_since", "root", "alias", "try_files", "index",
        "expires", "max_ranges",
    }

    server_entries = []
    location_stack = []
    directive_pattern = re.compile(
        r"^(" + "|".join(sorted(relevant)) + r")\b\s*(.*?)\s*;\s*$"
    )
    for _, line, relative_depth in selected[0]:
        code = parser.strip_comment(line).strip()
        while location_stack and relative_depth <= location_stack[-1][0]:
            location_stack.pop()
        location_match = re.match(r"^location\s+(.+?)\s*\{", code)
        if location_match:
            location_stack.append((relative_depth, re.sub(r"\s+", " ", location_match.group(1).strip())))
            continue
        match = directive_pattern.match(code)
        if not match:
            continue
        directive, value = match.groups()
        scope = "location" if location_stack else "server"
        entry = {"scope": scope, "directive": directive, "value": value.strip()}
        if location_stack:
            entry["location"] = location_stack[-1][1]
        server_entries.append(entry)

    # nginx -T prints included conf.d files as separate sections without their
    # enclosing http wrapper. Treat top-level directives in those files as
    # HTTP context, while excluding every server block.
    http_entries = []
    current_file = "<unknown>"
    depth = 0
    explicit_http = False
    implicit_conf_d_http = False
    server_base_depth = None
    for line in content.splitlines():
        if line.startswith("# configuration file ") and line.endswith(":"):
            current_file = line[len("# configuration file "):-1]
            depth = 0
            explicit_http = False
            implicit_conf_d_http = current_file.startswith("/etc/nginx/conf.d/")
            server_base_depth = None
            continue

        code = parser.strip_comment(line).strip()
        if not code:
            continue

        starts_http = bool(re.match(r"^http\s*\{", code))
        starts_server = bool(re.match(r"^server\s*\{", code))
        if starts_http:
            explicit_http = True
        if starts_server and server_base_depth is None:
            server_base_depth = depth

        in_http_scope = (
            server_base_depth is None
            and ((explicit_http and depth == 1) or
                 (not explicit_http and implicit_conf_d_http and depth == 0))
        )
        if in_http_scope:
            match = directive_pattern.match(code)
            if match:
                directive, value = match.groups()
                http_entries.append({
                    "scope": "http",
                    "directive": directive,
                    "value": value.strip(),
                    "source": current_file if current_file.startswith("/etc/nginx/") else "<external config withheld>",
                })

        depth += parser.brace_delta(line)
        if server_base_depth is not None and depth <= server_base_depth:
            server_base_depth = None
        if explicit_http and depth <= 0:
            explicit_http = False

    return {
        "status": "PARSED",
        "httpDirectives": http_entries,
        "stagingServerDirectives": server_entries,
    }


def inspect_nginx_main_pid_file(content: str):
    """Read only the main-context Nginx pid directive from the first nginx -T file."""
    parser = load_nginx_parser()
    in_first_file = False
    first_file_complete = False
    depth = 0
    values = []
    for line in content.splitlines():
        if line.startswith("# configuration file ") and line.endswith(":"):
            if in_first_file:
                first_file_complete = True
                break
            in_first_file = True
            continue
        if not in_first_file or first_file_complete:
            continue
        code = parser.strip_comment(line).strip()
        if not code:
            continue
        if depth == 0:
            match = re.match(r"^pid\s+(.+?)\s*;\s*$", code)
            if match:
                value = match.group(1).strip()
                if len(value.split()) == 1 and value.startswith("/"):
                    values.append(value)
        depth += parser.brace_delta(line)
    if len(values) > 1:
        fail("Nginx main configuration declares multiple PID files.")
    return values[0] if values else None


def systemd_exec_details(value: str):
    path_match = re.search(r"(?:^|[;{ ])path=([^;]+)", value or "")
    argv_match = re.search(
        r"argv\[\]=(.*?)(?:\s;\s(?:ignore_errors|start_time|stop_time|pid|code|status)=|\s*\})",
        value or "",
    )
    path = path_match.group(1).strip() if path_match else None
    argv = argv_match.group(1).strip() if argv_match else ""
    config_match = re.search(r"(?:^|\s)-c(?:\s+|=)(\"[^\"]+\"|'[^']+'|[^\s;]+)", argv)
    config_path = config_match.group(1).strip("\"'") if config_match else None
    is_signal_reload = bool(re.search(r"(?:^|\s)-s\s+reload(?:\s|$)", argv))
    is_hup = bool(re.search(r"(?:^|\s)(?:-s\s+HUP|HUP)(?:\s|$)", argv))
    return {
        "path": path,
        "argv": argv,
        "configPath": config_path,
        "isSignalReload": is_signal_reload,
        "isHup": is_hup,
    }


def inspect_nginx_transition_log_evidence(content: str, snapshot_created_at: str,
                                      log_root: Path = Path("/var/log/nginx")):
    """Read bounded Nginx error-log evidence around one immutable Web switch snapshot."""
    if not snapshot_created_at:
        return {"status": "UNAVAILABLE", "detail": "Snapshot creation time is unavailable."}
    try:
        snapshot_time = datetime.fromisoformat(snapshot_created_at.replace("Z", "+00:00"))
        if snapshot_time.tzinfo is None:
            snapshot_time = snapshot_time.replace(tzinfo=timezone.utc)
        snapshot_epoch = snapshot_time.timestamp()
    except (TypeError, ValueError, OverflowError):
        return {"status": "UNAVAILABLE", "detail": "Snapshot creation time is invalid."}

    parser = load_nginx_parser()
    configured_logs = set()
    for line in content.splitlines():
        code = parser.strip_comment(line).strip()
        match = re.match(r"^error_log\s+(\S+)(?:\s+[^;]+)?\s*;\s*$", code)
        if not match:
            continue
        raw_path = match.group(1)
        candidate = Path(raw_path)
        if candidate.is_absolute() and candidate.parent == log_root:
            configured_logs.add(candidate)

    if not configured_logs:
        return {
            "status": "NO_SAFE_FILE_LOG_CONFIGURED",
            "detail": "No absolute Nginx error log under the fixed /var/log/nginx allowlist was found.",
            "events": [],
        }

    try:
        root_stat = log_root.lstat()
        if not stat.S_ISDIR(root_stat.st_mode) or stat.S_ISLNK(root_stat.st_mode):
            return {"status": "UNAVAILABLE", "detail": "The fixed Nginx log directory is not a real directory."}
    except OSError as error:
        return {"status": "UNAVAILABLE", "detail": "The fixed Nginx log directory could not be read: " + type(error).__name__}

    files = set()
    for configured in configured_logs:
        files.add(configured)
        files.update(configured.parent.glob(configured.name + ".*"))
        files.update(configured.parent.glob(configured.name + "-*"))

    local_timezone = datetime.now().astimezone().tzinfo or timezone.utc
    window_start = snapshot_epoch - 300
    window_end = snapshot_epoch + 300
    events = []
    files_read = []
    skipped_files = 0

    for log_file in sorted(files, key=lambda item: item.name):
        try:
            file_stat = log_file.lstat()
            if (
                log_file.parent != log_root
                or not stat.S_ISREG(file_stat.st_mode)
                or stat.S_ISLNK(file_stat.st_mode)
                or file_stat.st_size > 64 * 1024 * 1024
            ):
                skipped_files += 1
                continue
            with log_file.open("rb") as stream:
                if file_stat.st_size > 8 * 1024 * 1024:
                    stream.seek(-8 * 1024 * 1024, os.SEEK_END)
                raw_lines = stream.read(8 * 1024 * 1024).decode("utf-8", "replace").splitlines()
            files_read.append(log_file.name)
        except OSError:
            skipped_files += 1
            continue

        for raw_line in raw_lines:
            match = re.match(r"^(\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) \[([a-z]+)\] (.*)$", raw_line)
            if not match:
                continue
            try:
                line_time = datetime.strptime(match.group(1), "%Y/%m/%d %H:%M:%S").replace(tzinfo=local_timezone)
                line_epoch = line_time.timestamp()
            except (ValueError, OverflowError):
                continue
            if line_epoch < window_start or line_epoch > window_end:
                continue

            level = match.group(2)
            message = match.group(3)
            lower_message = message.lower()
            relevant = (
                "signal" in lower_message
                or "reconfigur" in lower_message
                or "worker process" in lower_message
                or level in ("emerg", "alert", "crit", "error")
                or "permission denied" in lower_message
                or "failed" in lower_message
            )
            if not relevant:
                continue

            message = re.sub(r"\bclient:\s*[^,]+", "client: <redacted>", message)
            message = re.sub(r'\brequest:\s*"[^"]*"', 'request: "<redacted>"', message)
            message = re.sub(r'\bhost:\s*"[^"]*"', 'host: "<redacted>"', message)
            message = re.sub(r'\bupstream:\s*"[^"]*"', 'upstream: "<redacted>"', message)
            message = re.sub(r"(?<![A-Za-z0-9])(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?", "<ip>", message)
            events.append({
                "timestamp": match.group(1),
                "level": level,
                "message": message[:600],
                "logFile": log_file.name,
            })

    events.sort(key=lambda item: (item["timestamp"], item["logFile"]))
    snapshot_utc = datetime.fromtimestamp(snapshot_epoch, timezone.utc)
    return {
        "status": "READ" if events else "NO_MATCHING_EVENTS",
        "snapshotCreatedAt": snapshot_utc.isoformat(),
        "windowStartUtc": datetime.fromtimestamp(window_start, timezone.utc).isoformat(),
        "windowEndUtc": datetime.fromtimestamp(window_end, timezone.utc).isoformat(),
        "filesRead": sorted(set(files_read)),
        "skippedFiles": skipped_files,
        "eventCount": len(events),
        "events": events[-50:],
    }


def inspect_nginx_runtime(paths, runner=run_command, snapshot_created_at=None):
    """Read Nginx systemd, PID-file and process identity without changing host state."""
    output = runner(paths["systemctl"], [
        "show", "nginx.service",
        "--property=ActiveState,MainPID,ReloadResult,FragmentPath,ExecMainStartTimestamp,ExecReload,ExecStart,PIDFile,Type",
    ], timeout=15)
    properties = {}
    for line in output.splitlines():
        name, separator, value = line.partition("=")
        if separator:
            properties[name] = value

    exec_start = systemd_exec_details(properties.get("ExecStart", ""))
    exec_reload = systemd_exec_details(properties.get("ExecReload", ""))
    result = {
        "status": "READ",
        "activeState": properties.get("ActiveState", "UNKNOWN"),
        "mainPid": properties.get("MainPID", "UNKNOWN"),
        "reloadResult": properties.get("ReloadResult", "UNKNOWN"),
        "unitFile": properties.get("FragmentPath", "UNKNOWN"),
        "masterStartTimestamp": properties.get("ExecMainStartTimestamp", "UNKNOWN"),
        "serviceType": properties.get("Type", "UNKNOWN"),
        "systemdPidFile": properties.get("PIDFile") or None,
        "execStartPath": exec_start["path"] or "UNKNOWN",
        "execStartConfigPath": exec_start["configPath"] or "DEFAULT",
        "execReloadPath": exec_reload["path"] or "UNKNOWN",
        "execReloadConfigPath": exec_reload["configPath"] or "DEFAULT",
    }

    if exec_reload["isHup"]:
        result["reloadMechanism"] = "SIGHUP"
    elif exec_reload["isSignalReload"]:
        result["reloadMechanism"] = "NGINX_RELOAD_SIGNAL"
    else:
        result["reloadMechanism"] = "UNKNOWN"

    result["reloadAndStartConfigMatch"] = (
        exec_start["configPath"] == exec_reload["configPath"]
        if exec_start["path"] and exec_reload["path"] else None
    )

    main_pid = properties.get("MainPID", "")
    if not re.fullmatch(r"[1-9][0-9]*", main_pid):
        result["status"] = "PARTIAL"
        result["detail"] = "Nginx systemd MainPID is not a running numeric process."
        return result

    proc_root = Path(paths.get("proc_root", "/proc"))
    master_dir = proc_root / main_pid
    try:
        master_executable = os.readlink(master_dir / "exe")
    except OSError as error:
        result["status"] = "PARTIAL"
        result["detail"] = "Nginx master process identity could not be read: " + type(error).__name__
        return result

    result["masterExecutable"] = master_executable
    master_start_ticks = None
    try:
        master_stat_text = (master_dir / "stat").read_text(encoding="utf-8")
        master_close_paren = master_stat_text.rfind(")")
        master_fields = master_stat_text[master_close_paren + 2:].split()
        if master_close_paren >= 0 and len(master_fields) > 19 and master_fields[19].isdigit():
            master_start_ticks = int(master_fields[19])
            result["masterStartTicksSinceBoot"] = str(master_start_ticks)
        else:
            result["masterStartTicksSinceBoot"] = "UNAVAILABLE"
    except OSError:
        result["masterStartTicksSinceBoot"] = "UNAVAILABLE"

    boot_time_epoch = None
    ticks_per_second = None
    try:
        for proc_stat_line in (proc_root / "stat").read_text(encoding="ascii").splitlines():
            if proc_stat_line.startswith("btime "):
                boot_time_epoch = int(proc_stat_line.split()[1])
                break
        ticks_per_second = int(os.sysconf("SC_CLK_TCK"))
        if ticks_per_second <= 0:
            ticks_per_second = None
    except (OSError, ValueError, IndexError, TypeError):
        boot_time_epoch = None
        ticks_per_second = None

    snapshot_epoch = None
    if snapshot_created_at:
        try:
            snapshot_dt = datetime.fromisoformat(snapshot_created_at.replace("Z", "+00:00"))
            if snapshot_dt.tzinfo is None:
                snapshot_dt = snapshot_dt.replace(tzinfo=timezone.utc)
            snapshot_epoch = snapshot_dt.timestamp()
        except (TypeError, ValueError, OverflowError):
            snapshot_epoch = None

    if boot_time_epoch is not None and master_start_ticks is not None and ticks_per_second:
        master_epoch = boot_time_epoch + master_start_ticks / ticks_per_second
        result["masterStartTimeUtc"] = datetime.fromtimestamp(master_epoch, timezone.utc).isoformat()
    else:
        result["masterStartTimeUtc"] = "UNAVAILABLE"
    result["masterExecutableMatchesPinned"] = master_executable == str(paths["nginx"])
    result["execStartMatchesMasterBinary"] = exec_start["path"] == master_executable if exec_start["path"] else None
    result["execReloadMatchesMasterBinary"] = exec_reload["path"] == master_executable if exec_reload["path"] else None

    try:
        master_command = (master_dir / "cmdline").read_bytes().replace(b"\0", b" ").decode("utf-8", "replace")
    except OSError:
        master_command = ""
    master_config_match = re.search(r"(?:^|\s)-c(?:\s+|=)(\"[^\"]+\"|'[^']+'|[^\s;]+)", master_command)
    master_config_path = master_config_match.group(1).strip("\"'") if master_config_match else None
    result["masterConfigPath"] = master_config_path or "DEFAULT"
    result["masterConfigMatchesExecStart"] = (
        master_config_path == exec_start["configPath"]
        if exec_start["path"] else None
    )
    result["masterConfigMatchesExecReload"] = (
        master_config_path == exec_reload["configPath"]
        if exec_reload["path"] else None
    )

    try:
        nginx_dump = runner(paths["nginx"], ["-T"], timeout=30)
        configured_pid_file = inspect_nginx_main_pid_file(nginx_dump)
        result["nginxConfigPidFile"] = configured_pid_file or "DEFAULT"
    except Exception as error:
        configured_pid_file = None
        result["nginxConfigPidFile"] = "UNAVAILABLE"
        result["pidFileInspectionDetail"] = type(error).__name__

    systemd_pid_file = properties.get("PIDFile") or None
    if configured_pid_file and systemd_pid_file:
        result["nginxAndSystemdPidFileMatch"] = configured_pid_file == systemd_pid_file
    else:
        result["nginxAndSystemdPidFileMatch"] = None

    effective_pid_file = configured_pid_file or systemd_pid_file
    result["pidFilePath"] = effective_pid_file or "DEFAULT_OR_UNKNOWN"
    result["pidFileValue"] = "UNAVAILABLE"
    result["pidFileMatchesMainPid"] = None
    if effective_pid_file:
        pid_path = Path(effective_pid_file)
        allowed_parent = str(pid_path.parent) in ("/run", "/var/run")
        safe_name = bool(re.fullmatch(r"[A-Za-z0-9_.-]+", pid_path.name)) and pid_path.name not in (".", "..")
        runtime_root = Path(paths.get("runtime_root", "/run"))
        read_path = runtime_root / pid_path.name
        if not pid_path.is_absolute() or not allowed_parent or not safe_name:
            result["pidFileValue"] = "UNSAFE_PATH"
        else:
            try:
                pid_stat = read_path.lstat()
                if not stat.S_ISREG(pid_stat.st_mode) or stat.S_ISLNK(pid_stat.st_mode):
                    result["pidFileValue"] = "UNSAFE_FILE"
                else:
                    pid_value = read_path.read_text(encoding="ascii").strip()
                    if re.fullmatch(r"[1-9][0-9]{0,9}", pid_value):
                        result["pidFileValue"] = pid_value
                        result["pidFileMatchesMainPid"] = pid_value == main_pid
                    else:
                        result["pidFileValue"] = "INVALID_CONTENT"
            except OSError as error:
                result["pidFileValue"] = "UNAVAILABLE_" + type(error).__name__

    result["reloadTargetCoherent"] = (
        result["execReloadMatchesMasterBinary"] is True
        and result["masterConfigMatchesExecReload"] is True
        and result["reloadAndStartConfigMatch"] is True
        and result["pidFileMatchesMainPid"] is True
        and result["nginxAndSystemdPidFileMatch"] in (True, None)
    )

    worker_count = 0
    worker_processes = []
    try:
        entries = list(proc_root.iterdir())
    except OSError as error:
        result["status"] = "PARTIAL"
        result["detail"] = "Nginx process table could not be read: " + type(error).__name__
        return result

    for entry in entries:
        if not entry.name.isdigit() or entry.name == main_pid:
            continue
        try:
            stat_text = (entry / "stat").read_text(encoding="utf-8")
            close_paren = stat_text.rfind(")")
            fields = stat_text[close_paren + 2:].split()
            if close_paren < 0 or len(fields) < 2 or int(fields[1]) != int(main_pid):
                continue
            command_line = (entry / "cmdline").read_bytes()
            if b"worker process" in command_line:
                worker_count += 1
                worker_executable = os.readlink(entry / "exe")
                worker_start_ticks = int(fields[19]) if len(fields) > 19 and fields[19].isdigit() else None
                worker_item = {
                    "pid": entry.name,
                    "startTicksSinceBoot": str(worker_start_ticks) if worker_start_ticks is not None else "UNKNOWN",
                    "executableMatchesPinned": worker_executable == str(paths["nginx"]),
                    "startedAfterMasterStart": (
                        worker_start_ticks > master_start_ticks
                        if worker_start_ticks is not None and master_start_ticks is not None else None
                    ),
                }
                if boot_time_epoch is not None and worker_start_ticks is not None and ticks_per_second:
                    worker_epoch = boot_time_epoch + worker_start_ticks / ticks_per_second
                    worker_item["startTimeUtc"] = datetime.fromtimestamp(worker_epoch, timezone.utc).isoformat()
                    worker_item["startedAfterSnapshot"] = (
                        worker_epoch > snapshot_epoch if snapshot_epoch is not None else None
                    )
                else:
                    worker_item["startTimeUtc"] = "UNAVAILABLE"
                    worker_item["startedAfterSnapshot"] = None
                worker_processes.append(worker_item)
        except (OSError, ValueError):
            continue

    result["workerCount"] = worker_count
    result["workerProcesses"] = sorted(worker_processes, key=lambda item: int(item["pid"]))
    result["workerGenerationAfterMasterStart"] = (
        any(item["startedAfterMasterStart"] is True for item in worker_processes)
        if worker_processes else None
    )
    result["workersStartedAfterSnapshot"] = (
        sum(1 for item in worker_processes if item["startedAfterSnapshot"] is True)
        if snapshot_epoch is not None else None
    )
    return result


PROCESS_ENVIRONMENT_KEYS = frozenset({
    "NODE_ENV",
    "STAGING_ENVIRONMENT",
    "PORT",
    "ZARINPAL_SANDBOX",
    "ZARINPAL_LIVE_PAYMENTS_ALLOWED",
    "PAYMENT_CALLBACK_URL",
})


def read_allowed_process_environment(pid: str, proc_root: Path = Path("/proc")) -> dict[str, str]:
    """Read the allowlisted values from Linux's NUL-delimited process environment."""
    if not re.fullmatch(r"[1-9][0-9]*", str(pid or "")):
        fail("Staging API process ID is invalid.")
    raw_environment = (Path(proc_root) / str(pid) / "environ").read_bytes()
    environment = {}
    for entry in raw_environment.split(b"\0"):
        key, separator, value = entry.partition(b"=")
        if not separator:
            continue
        name = key.decode("utf-8", "ignore")
        if name in PROCESS_ENVIRONMENT_KEYS:
            environment[name] = value.decode("utf-8", "ignore")
    return environment


def verify_api_release(sha: str, releases_root: Path = RELEASES_ROOT, runner=run_command, api_current: Path = API_CURRENT):
    expected_backend = releases_root / sha / "back-end"
    api_pointer_stat = api_current.lstat()
    if not stat.S_ISLNK(api_pointer_stat.st_mode):
        fail("API current path is not a symbolic link to the active immutable release.")
    api_pointer_target = api_current.resolve(strict=True)
    if api_pointer_target != expected_backend:
        fail("Web release switch refused because the API pointer is not on the same release SHA.")
    service = "persoona-staging-api.service"
    def show(prop):
        return runner(SYSTEMCTL, ["show", service, "--property=" + prop, "--value"])
    active = show("ActiveState")
    pid = show("MainPID")
    user = show("User")
    working = show("WorkingDirectory")
    if active != "active" or user != "deploy" or working != str(api_current) or not re.fullmatch(r"[1-9][0-9]*", pid):
        fail("Staging API service identity is not healthy for this web release.")
    environment = read_allowed_process_environment(pid)
    expected_environment = {
        "NODE_ENV": "production",
        "STAGING_ENVIRONMENT": "true",
        "PORT": "5001",
        "ZARINPAL_SANDBOX": "true",
        "ZARINPAL_LIVE_PAYMENTS_ALLOWED": "false",
        "PAYMENT_CALLBACK_URL": "https://staging-api.persoona.ir/api/payments/callback",
    }
    if any(environment.get(key) != value for key, value in expected_environment.items()):
        fail("Staging API process environment is not explicitly Sandbox-only.")
    process_cwd = Path("/proc") / pid / "cwd"
    if process_cwd.resolve(strict=True) != expected_backend:
        fail("Staging API process CWD does not match the selected release SHA.")
    temp = Path(tempfile.mkdtemp(prefix="persoona-web-api-health."))
    try:
        root_out = temp / "api-root.txt"
        status = runner(CURL, [
            "--silent", "--show-error", "--fail", "--connect-timeout", "3", "--max-time", "10",
            "--resolve", API_SERVER_NAME + ":443:127.0.0.1",
            "-o", root_out, "-w", "%{http_code}",
            "https://" + API_SERVER_NAME + "/",
        ])
        if status != "200" or root_out.read_text(encoding="utf-8") != "Backend is working!":
            fail("Staging API root health check failed before web activation.")
        products_out = temp / "products.json"
        status = runner(CURL, [
            "--silent", "--show-error", "--fail", "--connect-timeout", "3", "--max-time", "10",
            "--resolve", API_SERVER_NAME + ":443:127.0.0.1",
            "-o", products_out, "-w", "%{http_code}",
            "https://" + API_SERVER_NAME + "/api/products",
        ])
        if status != "200":
            fail("Staging Products API health check failed before web activation.")
        json.loads(products_out.read_text(encoding="utf-8"))
    finally:
        shutil.rmtree(temp, ignore_errors=True)


SERVED_ROUTE_RETRY_ATTEMPTS = 6
SERVED_ROUTE_RETRY_DELAY_SECONDS = 0.5


def verify_served_release(release, runner=run_command, curl=CURL):
    """Verify both frontend routes, tolerating short Nginx reload convergence windows."""
    temp = Path(tempfile.mkdtemp(prefix="persoona-web-release-health."))
    try:
        expected_sha256 = release["indexSha256"]
        last_route_failures = []
        route_results = {}
        completed_attempt = 0

        for attempt in range(1, SERVED_ROUTE_RETRY_ATTEMPTS + 1):
            attempt_results = {}
            route_failures = []
            for route_name, route_path in (("root", "/"), ("direct_index", "/index.html")):
                index_out = temp / (route_name + "-" + str(attempt) + ".html")
                url = "https://" + SERVER_NAME + route_path + "?__persoona_release_probe=" + os.urandom(8).hex()
                try:
                    response = runner(curl, [
                        "--silent", "--show-error", "--http1.1",
                        "--connect-timeout", "2", "--max-time", "5",
                        "--resolve", SERVER_NAME + ":443:127.0.0.1",
                        "-H", "Accept-Encoding: identity",
                        "-H", "Cache-Control: no-cache",
                        "-H", "Pragma: no-cache",
                        "-H", "Connection: close",
                        "-o", index_out,
                        "-w", "%{http_code}\t%{remote_ip}\t%{content_type}\t%{size_download}",
                        url,
                    ], timeout=10)
                except Exception as error:
                    route_failures.append(
                        route_name + ":transport_error=" + type(error).__name__
                        + "; expected_sha256=" + expected_sha256
                    )
                    continue

                fields = response.split("\t")
                http_status = fields[0] if fields else "UNKNOWN"
                remote_ip = fields[1] if len(fields) > 1 else "UNKNOWN"
                content_type = fields[2] if len(fields) > 2 else "UNKNOWN"
                downloaded_bytes = fields[3] if len(fields) > 3 else "UNKNOWN"
                actual_sha256 = hash_file(index_out) if index_out.is_file() else "MISSING"
                actual_bytes = str(index_out.stat().st_size) if index_out.is_file() else "MISSING"

                if http_status == "200" and actual_sha256 == expected_sha256:
                    attempt_results[route_name] = {
                        "httpStatus": http_status,
                        "sha256": actual_sha256,
                        "bytes": actual_bytes,
                        "downloadedBytes": downloaded_bytes,
                        "remoteIp": remote_ip,
                        "contentType": content_type,
                    }
                else:
                    reason = "unexpected HTTP status" if http_status != "200" else "content hash mismatch"
                    route_failures.append(
                        route_name + ":" + reason
                        + "; http_status=" + http_status
                        + "; expected_sha256=" + expected_sha256
                        + "; actual_sha256=" + actual_sha256
                        + "; expected_bytes=" + str(release.get("indexSizeBytes", "UNKNOWN"))
                        + "; actual_bytes=" + actual_bytes
                        + "; downloaded_bytes=" + downloaded_bytes
                        + "; remote_ip=" + remote_ip
                        + "; content_type=" + content_type
                    )

            if not route_failures:
                route_results = attempt_results
                completed_attempt = attempt
                break

            last_route_failures = route_failures
            if attempt < SERVED_ROUTE_RETRY_ATTEMPTS:
                time.sleep(SERVED_ROUTE_RETRY_DELAY_SECONDS)
        else:
            fail(
                "Staging frontend route verification failed after "
                + str(SERVED_ROUTE_RETRY_ATTEMPTS) + " attempts: "
                + " | ".join(last_route_failures) + "."
            )

        verification = {
            "status": "PASS",
            "attempts": completed_attempt,
            "expectedSha256": expected_sha256,
            "indexRoutes": route_results,
        }
        if release.get("sha") is None:
            return verification

        marker_out = temp / "build.json"
        marker_status = "UNKNOWN"
        marker_response = ""
        for attempt in range(1, 4):
            try:
                marker_response = runner(curl, [
                    "--silent", "--show-error", "--http1.1",
                    "--connect-timeout", "2", "--max-time", "5",
                    "--resolve", SERVER_NAME + ":443:127.0.0.1",
                    "-H", "Cache-Control: no-cache",
                    "-H", "Pragma: no-cache",
                    "-H", "Connection: close",
                    "-o", marker_out, "-w", "%{http_code}",
                    "https://" + SERVER_NAME + "/persoona-staging-build.json?__persoona_release_probe=" + os.urandom(8).hex(),
                ], timeout=10)
                marker_status = marker_response
                if marker_status == "200":
                    break
            except Exception as error:
                marker_status = "transport_error=" + type(error).__name__
            if attempt < 3:
                time.sleep(SERVED_ROUTE_RETRY_DELAY_SECONDS)
        if marker_status != "200":
            fail("Staging frontend build marker endpoint did not return HTTP 200 after 3 attempts.")
        served = json.loads(marker_out.read_text(encoding="utf-8"))
        if served.get("sourceCommit") != release["sha"] or served.get("serverLivePaymentsAllowed") is not False:
            fail("Served Staging frontend build marker does not match the selected release.")
        verification["buildMarker"] = {
            "status": "PASS",
            "sourceCommit": served.get("sourceCommit"),
        }
        return verification
    finally:
        shutil.rmtree(temp, ignore_errors=True)

def make_snapshot_id():
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + os.urandom(6).hex()


def create_snapshot(paths, snapshot):
    root = paths["snapshot_root"]
    root.parent.mkdir(mode=0o700, parents=False, exist_ok=True)
    parent_stat = root.parent.lstat()
    if not stat.S_ISDIR(parent_stat.st_mode) or stat.S_ISLNK(parent_stat.st_mode):
        fail("Staging web rollback parent directory is unsafe.")
    if parent_stat.st_uid != os.geteuid() or (stat.S_IMODE(parent_stat.st_mode) & 0o077):
        fail("Staging web rollback parent directory must be private to the executing privileged identity.")
    root.mkdir(mode=0o700, exist_ok=True)
    root_stat = root.lstat()
    if not stat.S_ISDIR(root_stat.st_mode) or stat.S_ISLNK(root_stat.st_mode):
        fail("Staging web rollback directory is unsafe.")
    if root_stat.st_uid != os.geteuid() or (stat.S_IMODE(root_stat.st_mode) & 0o077):
        fail("Staging web rollback directory must be private to the executing privileged identity.")
    directory = root / snapshot["snapshotId"]
    directory.mkdir(mode=0o700)
    config_copy = directory / "nginx.conf"
    shutil.copyfile(paths["config"], config_copy, follow_symlinks=False)
    os.chmod(config_copy, 0o600)
    config_copy_sha = hash_file(config_copy)
    snapshot["configSnapshotSha256"] = config_copy_sha
    snapshot["configMode"] = stat.S_IMODE(paths["config"].lstat().st_mode)
    snapshot["configUid"] = paths["config"].lstat().st_uid
    snapshot["configGid"] = paths["config"].lstat().st_gid
    meta = directory / "snapshot.json"
    meta.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")
    os.chmod(meta, 0o600)
    return directory


def restore_config_snapshot(snapshot, snapshot_dir, config):
    config_copy = snapshot_dir / "nginx.conf"
    atomic_write_config(config_copy.read_text(encoding="utf-8"), config)
    os.chown(config, snapshot["configUid"], snapshot["configGid"])
    os.chmod(config, snapshot["configMode"])


def load_snapshot(paths, snapshot_id):
    if not SNAPSHOT_ID_RE.fullmatch(snapshot_id or ""):
        fail("Staging web rollback snapshot ID is malformed.")
    root = paths["snapshot_root"]
    if root.is_symlink() or not root.is_dir():
        fail("Staging web snapshot root is missing or symbolic.")
    directory = root / snapshot_id
    if directory.is_symlink() or not directory.is_dir():
        fail("Staging web snapshot directory is missing or symbolic.")
    meta = directory / "snapshot.json"
    st = meta.lstat()
    if not stat.S_ISREG(st.st_mode) or stat.S_ISLNK(st.st_mode) or st.st_size > 64 * 1024:
        fail("Staging web snapshot metadata is missing or unsafe.")
    snapshot = json.loads(meta.read_text(encoding="utf-8"))
    if snapshot.get("version") != 1 or snapshot.get("environment") != "STAGING_ONLY":
        fail("Staging web snapshot version/environment identity is invalid.")
    if snapshot.get("snapshotId") != snapshot_id:
        fail("Staging web snapshot ID does not match its directory.")
    if snapshot.get("configPath") != str(paths["config"]) or snapshot.get("webCurrent") != str(paths["web_current"]):
        fail("Staging web snapshot paths differ from the fixed Nginx/Web allowlist.")
    if snapshot.get("apiCurrent") != str(paths["api_current"]) or snapshot.get("service") != "persoona-staging-api.service":
        fail("Staging web snapshot API identity differs from the fixed Staging service allowlist.")
    if not SHA_RE.fullmatch(snapshot.get("activatedReleaseSha", "")):
        fail("Staging web snapshot activated release SHA is invalid.")
    previous_state = snapshot.get("previousNginxRoot")
    if previous_state not in ("LIVE", "WEB_CURRENT"):
        fail("Staging web snapshot prior Nginx root state is invalid.")
    expected_previous_root = str(paths["live_dist"]) if previous_state == "LIVE" else str(paths["web_current"])
    if snapshot.get("previousNginxRootPath") != expected_previous_root:
        fail("Staging web snapshot prior Nginx root path differs from the approved path.")
    if not SHA256_RE.fullmatch(snapshot.get("previousIndexSha256", "")):
        fail("Staging web snapshot prior index digest is invalid.")
    if not isinstance(snapshot.get("previousPointerExisted"), bool):
        fail("Staging web snapshot prior pointer state is invalid.")
    config_copy = directory / "nginx.conf"
    st = config_copy.lstat()
    if not stat.S_ISREG(st.st_mode) or stat.S_ISLNK(st.st_mode) or hash_file(config_copy) != snapshot.get("configSnapshotSha256"):
        fail("Staging web rollback Nginx snapshot checksum failed.")
    if snapshot["previousPointerExisted"]:
        previous_sha = snapshot.get("previousWebSha")
        expected = paths["releases_root"] / previous_sha / "front-end" / "dist"
        if (
            not SHA_RE.fullmatch(previous_sha or "")
            or snapshot.get("previousPointerTarget") != str(expected)
            or snapshot.get("previousNginxRoot") != "WEB_CURRENT"
        ):
            fail("Staging web snapshot contains an unapproved prior pointer target.")
    elif (
        snapshot.get("previousPointerTarget") is not None
        or snapshot.get("previousWebSha") is not None
        or snapshot.get("previousNginxRoot") != "LIVE"
    ):
        fail("Staging web snapshot describes a prior pointer that did not exist.")
    return snapshot, directory


def switch_staging_web_release(release_sha, paths=None, runner=run_command,
                               api_verifier=verify_api_release, served_verifier=verify_served_release):
    paths = paths or {
        "releases_root": RELEASES_ROOT,
        "web_current": WEB_CURRENT,
        "api_current": API_CURRENT,
        "live_dist": LIVE_DIST,
        "live_upload_root": LIVE_UPLOADS,
        "config": CONFIG,
        "snapshot_root": SNAPSHOT_ROOT,
        "nginx": NGINX,
        "systemctl": SYSTEMCTL,
        "curl": CURL,
    }
    paths = {key: Path(value) for key, value in paths.items()}
    release = resolve_release(release_sha, paths["releases_root"], paths["live_upload_root"])
    api_verifier(release_sha, paths["releases_root"], runner, paths["api_current"])
    config_stat = paths["config"].lstat()
    if (
        not stat.S_ISREG(config_stat.st_mode) or stat.S_ISLNK(config_stat.st_mode)
        or config_stat.st_uid != os.geteuid()
        or (stat.S_IMODE(config_stat.st_mode) & 0o022)
    ):
        fail("Pinned Staging Nginx configuration is missing, symbolic, or not protected from unprivileged writes.")
    content = paths["config"].read_text(encoding="utf-8")
    state, _, current_root = inspect_root(content, paths["web_current"], paths["live_dist"])
    if state not in ("LIVE", "WEB_CURRENT"):
        fail("Staging TLS vhost is not on the approved Live root or fixed Web current pointer.")
    pointer = read_pointer(paths["web_current"], paths["releases_root"])
    if state == "LIVE" and pointer["exists"]:
        fail("Nginx still points at Live while a web pointer already exists; manual reconciliation is required.")
    if state == "WEB_CURRENT" and not pointer["exists"]:
        fail("Nginx points at the Web current pointer but its symlink is missing.")
    if state == "WEB_CURRENT" and current_root != str(paths["web_current"]):
        fail("Staging Nginx Web current root differs from its fixed path.")
    previous_index = paths["live_dist"] / "index.html" if state == "LIVE" else pointer["target"] / "index.html"
    prev_stat = previous_index.lstat()
    if not stat.S_ISREG(prev_stat.st_mode) or stat.S_ISLNK(prev_stat.st_mode):
        fail("Previous Staging frontend index is missing or unsafe.")

    snapshot_id = make_snapshot_id()
    snapshot = {
        "version": 1,
        "environment": "STAGING_ONLY",
        "snapshotId": snapshot_id,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "configPath": str(paths["config"]),
        "webCurrent": str(paths["web_current"]),
        "activatedReleaseSha": release_sha,
        "previousWebSha": pointer["sha"],
        "previousPointerExisted": pointer["exists"],
        "previousPointerTarget": str(pointer["target"]) if pointer["exists"] else None,
        "previousNginxRoot": state,
        "previousNginxRootPath": current_root,
        "previousIndexSha256": hash_file(previous_index),
        "nginxConfigChanged": state == "LIVE",
        "apiCurrent": str(paths["api_current"]),
        "service": "persoona-staging-api.service",
    }
    snapshot_dir = create_snapshot(paths, snapshot)

    pointer_changed = False
    config_changed = False
    failure_stage = "initialize Web pointer switch"
    try:
        failure_stage = "atomically activate the immutable Web pointer"
        # The atomic helper can raise after os.replace() commits (for example,
        # if the following directory fsync fails). Mark before entering it so
        # rollback never mistakes a committed mutation for an untouched path.
        pointer_changed = True
        atomic_symlink(paths["web_current"], release["distRoot"])
        failure_stage = "prepare the exact Staging Nginx root change"
        updated, previous_state = load_nginx_parser().transform_config(
            content, str(paths["web_current"]), str(paths["web_current"]), str(paths["live_dist"])
        )
        if updated != content:
            failure_stage = "atomically write the Staging Nginx configuration"
            # As above, atomic_write_config may raise after replacing the file.
            config_changed = True
            atomic_write_config(updated, paths["config"])
        failure_stage = "validate the effective Nginx configuration"
        verify_effective_nginx(paths["config"], paths["nginx"], runner, paths["web_current"], paths["live_dist"])
        failure_stage = "reload Nginx for the Staging vhost"
        runner(paths["systemctl"], ["reload", "nginx.service"])
        failure_stage = "verify the frontend actually served by Staging"
        served_verifier(release, runner, paths["curl"])
        return {
            "status": "PASS",
            "snapshotId": snapshot_id,
            "releaseSha": release_sha,
            "webCurrent": str(paths["web_current"]),
            "nginxReloaded": True,
        }
    except Exception as original_error:
        rollback_stage = "restore the Nginx configuration snapshot"
        try:
            if config_changed:
                restore_config_snapshot(snapshot, snapshot_dir, paths["config"])
            rollback_stage = "restore the previous Web pointer"
            if pointer_changed:
                if pointer["exists"]:
                    atomic_symlink(paths["web_current"], pointer["target"])
                elif paths["web_current"].is_symlink():
                    paths["web_current"].unlink()
            rollback_stage = "validate the restored effective Nginx configuration"
            verify_effective_nginx(paths["config"], paths["nginx"], runner, paths["web_current"], paths["live_dist"])
            rollback_stage = "reload Nginx with the restored configuration"
            runner(paths["systemctl"], ["reload", "nginx.service"])
            old_release = {
                "sha": pointer["sha"],
                "indexSha256": snapshot["previousIndexSha256"],
            }
            rollback_stage = "verify the previously served Staging frontend"
            served_verifier(old_release, runner, paths["curl"])
        except Exception as rollback_error:
            fail(
                "Web release switch failed during " + failure_stage + ": " + str(original_error)
                + "; automatic rollback failed during " + rollback_stage + ": " + str(rollback_error)
                + "; retain snapshot " + snapshot_id + "."
            )
        fail(
            "Web release switch failed during " + failure_stage
            + "; the prior Staging frontend and Nginx config were restored. Snapshot: "
            + snapshot_id + ". Cause: " + str(original_error)
        )


def inspect_staging_web_release(snapshot_id, paths=None, runner=run_command,
                                  served_verifier=verify_served_release):
    """Read-only inspection of a failed Staging Web switch and its rollback snapshot."""
    paths = paths or {
        "releases_root": RELEASES_ROOT,
        "web_current": WEB_CURRENT,
        "api_current": API_CURRENT,
        "live_dist": LIVE_DIST,
        "live_upload_root": LIVE_UPLOADS,
        "config": CONFIG,
        "snapshot_root": SNAPSHOT_ROOT,
        "nginx": NGINX,
        "systemctl": SYSTEMCTL,
        "curl": CURL,
        "proc_root": Path("/proc"),
    }
    paths = {key: Path(value) for key, value in paths.items()}
    snapshot, snapshot_dir = load_snapshot(paths, snapshot_id)

    report = {
        "status": "INSPECTED",
        "snapshotId": snapshot_id,
        "snapshotActivatedReleaseSha": snapshot["activatedReleaseSha"],
        "snapshotPreviousNginxRoot": snapshot["previousNginxRoot"],
        "snapshotPreviousNginxRootPath": snapshot["previousNginxRootPath"],
        "snapshotPreviousPointerExisted": snapshot["previousPointerExisted"],
        "snapshotPreviousWebSha": snapshot["previousWebSha"],
        "snapshotDirectory": str(snapshot_dir),
        "snapshotConfigSha256": snapshot["configSnapshotSha256"],
    }

    try:
        pointer = read_pointer(paths["web_current"], paths["releases_root"])
        report["currentPointer"] = {
            "status": "PRESENT" if pointer["exists"] else "ABSENT",
            "sha": pointer["sha"],
            "target": str(pointer["target"]) if pointer["target"] else None,
        }
    except Exception as error:
        pointer = None
        report["currentPointer"] = {"status": "INVALID", "detail": str(error)}

    try:
        config_content = paths["config"].read_text(encoding="utf-8")
        state, _, root_value = inspect_root(config_content, paths["web_current"], paths["live_dist"])
        report["nginxConfig"] = {
            "status": "PARSED",
            "rootState": state,
            "root": root_value,
            "sha256": hash_file(paths["config"]),
        }
    except Exception as error:
        state = None
        report["nginxConfig"] = {"status": "INVALID", "detail": str(error)}

    try:
        report["effectiveNginx"] = verify_effective_nginx(paths["config"], paths["nginx"], runner, paths["web_current"], paths["live_dist"])
    except Exception as error:
        report["effectiveNginx"] = {"status": "FAIL", "detail": str(error)}

    try:
        candidate = resolve_release(
            snapshot["activatedReleaseSha"],
            paths["releases_root"],
            paths["live_upload_root"],
        )
        report["candidateRelease"] = {
            "status": "VERIFIED",
            "sha": candidate["sha"],
            "distRoot": str(candidate["distRoot"]),
            "indexSha256": candidate["indexSha256"],
            "indexSizeBytes": candidate["indexSizeBytes"],
            "buildMarkerSourceCommit": candidate["build"].get("sourceCommit"),
            "serverLivePaymentsAllowed": candidate["build"].get("serverLivePaymentsAllowed"),
        }
    except Exception as error:
        report["candidateRelease"] = {"status": "FAIL", "detail": str(error)}

    effective_dump = None
    try:
        effective_dump = runner(paths["nginx"], ["-T"], timeout=30)
        report["nginxLocationOverrides"] = inspect_effective_location_overrides(
            effective_dump, paths["web_current"], paths["live_dist"]
        )
        report["nginxFileServingPolicy"] = inspect_nginx_file_serving_policy(
            effective_dump, paths["web_current"], paths["live_dist"]
        )
    except Exception as error:
        report["nginxLocationOverrides"] = {"status": "FAIL", "detail": str(error)}

    try:
        report["nginxRuntime"] = inspect_nginx_runtime(paths, runner, snapshot.get("createdAt"))
    except Exception as error:
        report["nginxRuntime"] = {"status": "UNAVAILABLE", "detail": str(error)}

    try:
        report["nginxTransitionLogEvidence"] = inspect_nginx_transition_log_evidence(
            effective_dump or "", snapshot.get("createdAt")
        )
    except Exception as error:
        report["nginxTransitionLogEvidence"] = {
            "status": "UNAVAILABLE",
            "detail": "Bounded Nginx reload log inspection failed: " + type(error).__name__,
        }

    try:
        active = runner(paths["systemctl"], ["show", "nginx.service", "--property=ActiveState", "--value"])
        report["nginxService"] = {"status": "READ", "activeState": active}
    except Exception as error:
        report["nginxService"] = {"status": "UNAVAILABLE", "detail": str(error)}

    if pointer is not None and state == "WEB_CURRENT" and pointer["exists"]:
        try:
            current_release = resolve_release(pointer["sha"], paths["releases_root"], paths["live_upload_root"])
            verification = served_verifier(current_release, runner, paths["curl"])
            report["servedFrontend"] = {"status": "PASS", "releaseSha": pointer["sha"]}
            if isinstance(verification, dict):
                report["servedFrontend"]["verification"] = verification
        except Exception as error:
            report["servedFrontend"] = {"status": "FAIL", "releaseSha": pointer["sha"], "detail": str(error)}
    elif pointer is not None and state == "LIVE" and not pointer["exists"]:
        try:
            previous_live = {"sha": None, "indexSha256": snapshot["previousIndexSha256"]}
            verification = served_verifier(previous_live, runner, paths["curl"])
            report["servedFrontend"] = {"status": "PASS", "releaseSha": "LIVE"}
            if isinstance(verification, dict):
                report["servedFrontend"]["verification"] = verification
        except Exception as error:
            report["servedFrontend"] = {"status": "FAIL", "releaseSha": "LIVE", "detail": str(error)}
    else:
        report["servedFrontend"] = {
            "status": "NOT_CHECKED",
            "detail": "Current Nginx root and Web pointer do not form a recognized matching Staging state.",
        }

    return report


def rollback_staging_web_release(snapshot_id, paths=None, runner=run_command,
                                 api_verifier=verify_api_release, served_verifier=verify_served_release):
    paths = paths or {
        "releases_root": RELEASES_ROOT,
        "web_current": WEB_CURRENT,
        "api_current": API_CURRENT,
        "live_dist": LIVE_DIST,
        "live_upload_root": LIVE_UPLOADS,
        "config": CONFIG,
        "snapshot_root": SNAPSHOT_ROOT,
        "nginx": NGINX,
        "systemctl": SYSTEMCTL,
        "curl": CURL,
    }
    paths = {key: Path(value) for key, value in paths.items()}
    snapshot, snapshot_dir = load_snapshot(paths, snapshot_id)
    current = read_pointer(paths["web_current"], paths["releases_root"])
    if not current["exists"] or current["sha"] != snapshot["activatedReleaseSha"]:
        fail("Web rollback refused because the active pointer no longer matches this snapshot.")
    state, _, root_value = inspect_root(paths["config"].read_text(encoding="utf-8"), paths["web_current"], paths["live_dist"])
    if state != "WEB_CURRENT" or root_value != str(paths["web_current"]):
        fail("Web rollback refused because the active Nginx root changed after activation.")
    api_verifier(snapshot["activatedReleaseSha"], paths["releases_root"], runner, paths["api_current"])

    restore_config_snapshot(snapshot, snapshot_dir, paths["config"])
    if snapshot["previousPointerExisted"]:
        atomic_symlink(paths["web_current"], Path(snapshot["previousPointerTarget"]))
    else:
        paths["web_current"].unlink()
    verify_effective_nginx(paths["config"], paths["nginx"], runner, paths["web_current"], paths["live_dist"])
    runner(paths["systemctl"], ["reload", "nginx.service"])

    if snapshot["previousPointerExisted"]:
        old_target = Path(snapshot["previousPointerTarget"])
        previous_sha = snapshot["previousWebSha"]
        previous_release = resolve_release(previous_sha, paths["releases_root"], paths["live_upload_root"])
        if previous_release["distRoot"] != old_target:
            fail("Prior immutable web release no longer matches the rollback snapshot.")
        served_verifier(previous_release, runner, paths["curl"])
    else:
        # The pre-release Live tree may not have a build marker; verify its exact index bytes.
        temp = Path(tempfile.mkdtemp(prefix="persoona-web-rollback-check."))
        try:
            output = temp / "index.html"
            status = runner(paths["curl"], [
                "--silent", "--show-error", "--fail", "--connect-timeout", "3", "--max-time", "15",
                "--resolve", SERVER_NAME + ":443:127.0.0.1",
                "-H", "Accept-Encoding: identity",
                "-o", output, "-w", "%{http_code}",
                "https://" + SERVER_NAME + "/",
            ], timeout=20)
            if status != "200" or hash_file(output) != snapshot["previousIndexSha256"]:
                fail("Restored Live Staging index does not match the rollback snapshot.")
        finally:
            shutil.rmtree(temp, ignore_errors=True)
    return {"status": "ROLLBACK_PASS", "snapshotId": snapshot_id, "restoredRoot": snapshot["previousNginxRootPath"]}


def main():
    if os.geteuid() != 0 or os.environ.get("SUDO_USER") != "deploy":
        print("STAGING_WEB_RELEASE_SWITCH=FAIL; restricted Staging root invocation required.", file=sys.stderr)
        return 2
    if len(sys.argv) != 3 or sys.argv[1] not in ("activate", "rollback", "inspect"):
        print("STAGING_WEB_RELEASE_SWITCH=FAIL; expected activate <sha>, rollback <snapshot-id>, or inspect <snapshot-id>.", file=sys.stderr)
        return 2
    try:
        if sys.argv[1] == "activate":
            result = switch_staging_web_release(sys.argv[2])
            print("STAGING_WEB_RELEASE_SWITCH=" + result["status"])
            print("STAGING_WEB_RELEASE_SNAPSHOT=" + result["snapshotId"])
            print("STAGING_WEB_RELEASE_SHA=" + result.get("releaseSha", "restored"))
        elif sys.argv[1] == "rollback":
            result = rollback_staging_web_release(sys.argv[2])
            print("STAGING_WEB_RELEASE_SWITCH=" + result["status"])
            print("STAGING_WEB_RELEASE_SNAPSHOT=" + result["snapshotId"])
            print("STAGING_WEB_RELEASE_SHA=" + result.get("releaseSha", "restored"))
        else:
            result = inspect_staging_web_release(sys.argv[2])
            print("STAGING_WEB_RELEASE_DIAGNOSTICS_BEGIN")
            print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
            print("STAGING_WEB_RELEASE_DIAGNOSTICS_END")
        return 0
    except Exception as error:
        print("STAGING_WEB_RELEASE_SWITCH=FAILED; " + str(error), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
