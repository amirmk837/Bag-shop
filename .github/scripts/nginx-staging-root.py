#!/usr/bin/env python3
"""Fixed-path, Staging-only Nginx frontend-root editor for Persoona."""
import os, re, stat, sys, tempfile
from pathlib import Path

CONFIG = Path("/etc/nginx/conf.d/persoona-staging.conf")
SERVER_NAME = "staging.persoona.ir"
LIVE_ROOT = "/var/www/persoona-staging/front-end/dist"
CANDIDATE_ROOT = "/var/www/persoona-staging-candidate/front-end/dist"

def strip_comment(line):
    quote = None
    escaped = False
    for index, char in enumerate(line):
        if escaped:
            escaped = False
            continue
        if quote and char == "\\":
            escaped = True
            continue
        if quote:
            if char == quote:
                quote = None
            continue
        if char in ("'", '"'):
            quote = char
        elif char == "#":
            return line[:index]
    return line

def brace_delta(line):
    code = strip_comment(line)
    quote = None
    escaped = False
    delta = 0
    for char in code:
        if escaped:
            escaped = False
            continue
        if quote and char == "\\":
            escaped = True
            continue
        if quote:
            if char == quote:
                quote = None
            continue
        if char in ("'", '"'):
            quote = char
        elif char == "{":
            delta += 1
        elif char == "}":
            delta -= 1
    return delta

def find_server_blocks(lines):
    blocks = []
    depth = 0
    current = None
    base_depth = 0
    for index, line in enumerate(lines):
        code = strip_comment(line)
        if current is None and depth in (0, 1) and re.match(r"^\s*server\s*\{", code):
            current = []
            base_depth = depth
        if current is not None:
            current.append((index, line, depth - base_depth))
        depth += brace_delta(code)
        if depth < 0:
            raise ValueError("unbalanced Nginx braces")
        if current is not None and depth == base_depth:
            blocks.append(current)
            current = None
    if current is not None or depth != 0:
        raise ValueError("incomplete Nginx server block")
    return blocks

def top_level_directives(block):
    directives = []
    depth = 0
    pending_name = None
    pending_value = ""
    pending_line = None
    for index, line, _ in block:
        code = strip_comment(line)
        if depth == 1:
            stripped = code.strip()
            if pending_name is not None:
                pending_value += " " + stripped
            elif re.match(r"^(server_name|listen|root)\b", stripped):
                pending_name = stripped.split(None, 1)[0]
                pending_value = stripped
                pending_line = index
            if pending_name is not None and ";" in pending_value:
                statement = pending_value.split(";", 1)[0].strip()
                value = statement[len(pending_name):].strip()
                directives.append((pending_name, value, pending_line))
                pending_name = None
                pending_value = ""
                pending_line = None
        depth += brace_delta(code)
        if depth < 0:
            raise ValueError("invalid server block")
    if pending_name is not None:
        raise ValueError("unterminated directive")
    return directives

def inspect_config(content, extra_root=None, live_root=LIVE_ROOT):
    lines = content.splitlines(keepends=True)
    matches = []
    for block in find_server_blocks(lines):
        directives = top_level_directives(block)
        names = [value.split() for name, value, _ in directives if name == "server_name"]
        if not any(SERVER_NAME in values for values in names):
            continue
        listen_values = [value.split() for name, value, _ in directives if name == "listen"]
        tls_443 = any(
            any(re.fullmatch(r"(?:\[[^\]]+\]:)?443", token) for token in values)
            and "ssl" in values for values in listen_values
        )
        if not tls_443:
            continue
        roots = [(value, line_number) for name, value, line_number in directives if name == "root"]
        if len(roots) != 1:
            raise ValueError("TLS Staging vhost must have exactly one server-level root")
        root_value, line_number = roots[0]
        if len(root_value.split()) != 1:
            raise ValueError("invalid server-level root")
        matches.append((root_value, line_number))
    if len(matches) != 1:
        raise ValueError("exactly one TLS vhost must declare staging.persoona.ir")
    root_value, line_number = matches[0]
    if root_value == live_root:
        return "LIVE", line_number, root_value
    if root_value == CANDIDATE_ROOT:
        return "CANDIDATE", line_number, root_value
    if extra_root is not None and root_value == extra_root:
        return "WEB_CURRENT", line_number, root_value
    raise ValueError("Staging vhost root differs from the approved paths")

def transform_config(content, target_root=CANDIDATE_ROOT, extra_root=None, live_root=LIVE_ROOT):
    allowed_targets = {CANDIDATE_ROOT}
    if extra_root is not None:
        allowed_targets.add(extra_root)
    if target_root not in allowed_targets:
        raise ValueError("requested Nginx root is outside the helper allowlist")
    state, line_number, current_root = inspect_config(content, extra_root, live_root)
    if current_root == target_root:
        return content, state
    lines = content.splitlines(keepends=True)
    pattern = re.compile(
        r"^([ \t]*root[ \t]+)" + re.escape(current_root) + r"([ \t]*;[ \t]*(?:#.*)?(?:\r?\n)?)$"
    )
    updated, count = pattern.subn(
        lambda match: match.group(1) + target_root + match.group(2),
        lines[line_number], count=1
    )
    if count != 1:
        raise ValueError("could not safely replace the exact Staging root")
    lines[line_number] = updated
    changed = "".join(lines)
    state_after, _, root_after = inspect_config(changed, extra_root, live_root)
    if root_after != target_root:
        raise ValueError("post-edit Nginx validation failed")
    return changed, state

def write_atomic(content):
    before = CONFIG.stat(follow_symlinks=False)
    if not stat.S_ISREG(before.st_mode):
        raise ValueError("Nginx config is not a regular file")
    fd, temporary = tempfile.mkstemp(prefix=".persoona-staging-", dir=str(CONFIG.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as output:
            output.write(content)
            output.flush()
            os.fsync(output.fileno())
        os.chmod(temporary, stat.S_IMODE(before.st_mode))
        os.chown(temporary, before.st_uid, before.st_gid)
        os.replace(temporary, CONFIG)
        directory_fd = os.open(CONFIG.parent, os.O_DIRECTORY)
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)

def main():
    if os.geteuid() != 0 or len(sys.argv) != 2 or sys.argv[1] not in ("--inspect", "--apply"):
        print("NGINX_STAGING_ROOT=FAIL; invocation rejected", file=sys.stderr)
        return 2
    try:
        if CONFIG.is_symlink() or not CONFIG.is_file():
            raise ValueError("fixed Nginx config missing or symbolic")
        content = CONFIG.read_text(encoding="utf-8")
        state, _, _ = inspect_config(content)
        if sys.argv[1] == "--inspect":
            print("NGINX_STAGING_FRONTEND_ROOT=" + state)
            return 0
        changed, original_state = transform_config(content)
        if original_state == "LIVE":
            write_atomic(changed)
        print("NGINX_STAGING_FRONTEND_ROOT=CANDIDATE")
        print("NGINX_STAGING_ROOT_EDIT=" + ("APPLIED" if original_state == "LIVE" else "ALREADY_APPLIED"))
        return 0
    except Exception:
        print("NGINX_STAGING_ROOT=FAIL; configuration details withheld", file=sys.stderr)
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
