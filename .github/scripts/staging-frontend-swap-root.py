#!/usr/bin/env python3
"""Root-only, no-reload Staging frontend directory exchange.

The Nginx document-root path is intentionally unchanged. A merged Candidate
tree is prepared as a sibling and switched with Linux renameat2(RENAME_EXCHANGE).
The previous complete tree remains at NEXT_DIST for immediate rollback.
"""
from __future__ import annotations
import argparse
import ctypes
import errno
import hashlib
import os
import re
import stat
import sys
from pathlib import Path

LIVE_DIST = Path("/var/www/persoona-staging/front-end/dist")
CANDIDATE_DIST = Path("/var/www/persoona-staging-candidate/front-end/dist")
NEXT_DIST = Path("/var/www/persoona-staging/front-end/.persoona-candidate-dist-next")
ALLOWED_REPLACEMENTS = {"index.html", "persoona-staging-build.json"}
O_NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)
O_DIRECTORY = getattr(os, "O_DIRECTORY", 0)
RENAME_EXCHANGE = 2

def fail(message):
    raise RuntimeError(message)

def sha256_fd(fd):
    before = os.fstat(fd)
    if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
        fail("frontend tree contains a non-regular or multiply-linked file")
    digest = hashlib.sha256()
    total = 0
    os.lseek(fd, 0, os.SEEK_SET)
    while True:
        chunk = os.read(fd, 1024 * 1024)
        if not chunk:
            break
        digest.update(chunk)
        total += len(chunk)
    after = os.fstat(fd)
    fields = ("st_dev", "st_ino", "st_uid", "st_gid", "st_mode",
              "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns")
    if any(getattr(before, field) != getattr(after, field) for field in fields) or total != before.st_size:
        fail("frontend file changed while being fingerprinted")
    return digest.hexdigest()

def open_directory_path(path):
    if not O_NOFOLLOW or not O_DIRECTORY or not path.is_absolute():
        fail("Linux no-follow directory access and absolute paths are required")
    fd = os.open("/", os.O_RDONLY | O_DIRECTORY)
    try:
        for part in path.parts[1:]:
            next_fd = os.open(part, os.O_RDONLY | O_DIRECTORY | O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = next_fd
        return fd
    except Exception:
        os.close(fd)
        raise

def open_child_dir(parent_fd, name):
    fd = os.open(name, os.O_RDONLY | O_DIRECTORY | O_NOFOLLOW, dir_fd=parent_fd)
    if not stat.S_ISDIR(os.fstat(fd).st_mode):
        os.close(fd)
        fail("frontend path contains a non-directory component")
    return fd

def entry_stat(parent_fd, name):
    value = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
    if stat.S_ISLNK(value.st_mode):
        fail("frontend tree contains a symbolic link")
    if not (stat.S_ISDIR(value.st_mode) or stat.S_ISREG(value.st_mode)):
        fail("frontend tree contains a special file")
    return value

def scan_tree(root_fd, prefix=""):
    result = {}
    for name in sorted(os.listdir(root_fd)):
        if name in {".", ".."} or "/" in name:
            fail("frontend tree contains an invalid entry name")
        rel = f"{prefix}/{name}" if prefix else name
        before = entry_stat(root_fd, name)
        if stat.S_ISDIR(before.st_mode):
            child = open_child_dir(root_fd, name)
            try:
                opened = os.fstat(child)
                if (opened.st_dev, opened.st_ino) != (before.st_dev, before.st_ino):
                    fail("frontend directory changed during inspection")
                result.update(scan_tree(child, rel))
            finally:
                os.close(child)
            result[rel + "/"] = "directory"
        else:
            file_fd = os.open(name, os.O_RDONLY | O_NOFOLLOW, dir_fd=root_fd)
            try:
                opened = os.fstat(file_fd)
                if (opened.st_dev, opened.st_ino) != (before.st_dev, before.st_ino):
                    fail("frontend file changed during inspection")
                result[rel] = sha256_fd(file_fd)
            finally:
                os.close(file_fd)
    return result

def copy_file(source_fd, name, target_fd):
    source = os.open(name, os.O_RDONLY | O_NOFOLLOW, dir_fd=source_fd)
    try:
        before = os.fstat(source)
        if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
            fail("frontend source file is not a single-link regular file")
        temp_name = f".persoona-copy-{os.getpid()}-{hashlib.sha256((name + str(before.st_ino)).encode()).hexdigest()[:12]}"
        destination = os.open(temp_name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | O_NOFOLLOW,
                              0o644, dir_fd=target_fd)
        digest = hashlib.sha256()
        total = 0
        try:
            while True:
                chunk = os.read(source, 1024 * 1024)
                if not chunk:
                    break
                view = memoryview(chunk)
                while view:
                    written = os.write(destination, view)
                    view = view[written:]
                digest.update(chunk)
                total += len(chunk)
            after = os.fstat(source)
            fields = ("st_dev", "st_ino", "st_uid", "st_gid", "st_mode",
                      "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns")
            if any(getattr(before, field) != getattr(after, field) for field in fields) or total != before.st_size:
                fail("frontend source file changed while being copied")
            os.fchmod(destination, 0o755 if before.st_mode & 0o111 else 0o644)
            os.fsync(destination)
        except Exception:
            os.close(destination)
            try:
                os.unlink(temp_name, dir_fd=target_fd)
            except OSError:
                pass
            raise
        os.close(destination)
        os.rename(temp_name, name, src_dir_fd=target_fd, dst_dir_fd=target_fd)
        return digest.hexdigest()
    finally:
        os.close(source)

def copy_tree(source_fd, target_fd):
    for name in sorted(os.listdir(source_fd)):
        before = entry_stat(source_fd, name)
        if stat.S_ISDIR(before.st_mode):
            os.mkdir(name, 0o755, dir_fd=target_fd)
            src_child = open_child_dir(source_fd, name)
            dst_child = open_child_dir(target_fd, name)
            try:
                opened = os.fstat(src_child)
                if (opened.st_dev, opened.st_ino) != (before.st_dev, before.st_ino):
                    fail("frontend directory changed while being copied")
                copy_tree(src_child, dst_child)
                os.fchmod(dst_child, 0o755)
                os.fsync(dst_child)
            finally:
                os.close(src_child)
                os.close(dst_child)
        else:
            copy_file(source_fd, name, target_fd)
    os.fchmod(target_fd, 0o755)
    os.fsync(target_fd)

def overlay_tree(source_fd, target_fd, prefix=""):
    for name in sorted(os.listdir(source_fd)):
        rel = f"{prefix}/{name}" if prefix else name
        before = entry_stat(source_fd, name)
        try:
            existing = os.stat(name, dir_fd=target_fd, follow_symlinks=False)
            has_existing = True
        except FileNotFoundError:
            existing, has_existing = None, False
        if stat.S_ISDIR(before.st_mode):
            if has_existing and not stat.S_ISDIR(existing.st_mode):
                fail("Candidate frontend directory conflicts with an existing file")
            if not has_existing:
                os.mkdir(name, 0o755, dir_fd=target_fd)
            src_child = open_child_dir(source_fd, name)
            dst_child = open_child_dir(target_fd, name)
            try:
                opened = os.fstat(src_child)
                if (opened.st_dev, opened.st_ino) != (before.st_dev, before.st_ino):
                    fail("Candidate frontend directory changed during overlay")
                overlay_tree(src_child, dst_child, rel)
                os.fsync(dst_child)
            finally:
                os.close(src_child)
                os.close(dst_child)
        else:
            if has_existing:
                if not stat.S_ISREG(existing.st_mode):
                    fail("Candidate frontend file conflicts with a non-file path")
                old_fd = os.open(name, os.O_RDONLY | O_NOFOLLOW, dir_fd=target_fd)
                new_fd = os.open(name, os.O_RDONLY | O_NOFOLLOW, dir_fd=source_fd)
                try:
                    old_hash, new_hash = sha256_fd(old_fd), sha256_fd(new_fd)
                finally:
                    os.close(old_fd)
                    os.close(new_fd)
                if old_hash != new_hash and rel not in ALLOWED_REPLACEMENTS:
                    fail("Candidate frontend asset collision would break cached clients")
                if old_hash == new_hash:
                    continue
            copy_file(source_fd, name, target_fd)
    os.fsync(target_fd)

def remove_tree_at(parent_fd, name):
    directory_fd = open_child_dir(parent_fd, name)
    try:
        for child_name in os.listdir(directory_fd):
            value = os.stat(child_name, dir_fd=directory_fd, follow_symlinks=False)
            if stat.S_ISDIR(value.st_mode) and not stat.S_ISLNK(value.st_mode):
                remove_tree_at(directory_fd, child_name)
            else:
                os.unlink(child_name, dir_fd=directory_fd)
    finally:
        os.close(directory_fd)
    os.rmdir(name, dir_fd=parent_fd)

def open_rooted(path):
    return open_directory_path(path.parent), path.name

def sha256_named_file(directory_fd, name):
    fd = os.open(name, os.O_RDONLY | O_NOFOLLOW, dir_fd=directory_fd)
    try:
        return sha256_fd(fd)
    finally:
        os.close(fd)

def prepare(live, candidate, staged):
    live_parent_fd, live_name = open_rooted(live)
    candidate_parent_fd, candidate_name = open_rooted(candidate)
    staged_parent_fd, staged_name = open_rooted(staged)
    created = False
    try:
        if os.fstat(live_parent_fd).st_dev != os.fstat(staged_parent_fd).st_dev:
            fail("Staging frontend exchange path must be on the same filesystem")
        try:
            os.stat(staged_name, dir_fd=staged_parent_fd, follow_symlinks=False)
        except FileNotFoundError:
            pass
        else:
            fail("prepared Staging frontend path already exists; manual inspection is required")
        live_fd = open_child_dir(live_parent_fd, live_name)
        candidate_fd = open_child_dir(candidate_parent_fd, candidate_name)
        try:
            live_inventory = scan_tree(live_fd)
            candidate_inventory = scan_tree(candidate_fd)
            if "index.html" not in live_inventory:
                fail("current Staging frontend index is missing")
            for required in ("index.html", "persoona-staging-build.json"):
                if required not in candidate_inventory:
                    fail("Candidate Staging frontend is missing required build metadata")
            if not any(item.startswith("assets/") and not item.endswith("/") for item in candidate_inventory):
                fail("Candidate Staging frontend has no emitted assets")
            for rel, digest in candidate_inventory.items():
                if rel.endswith("/") or rel not in live_inventory:
                    continue
                if live_inventory[rel] != digest and rel not in ALLOWED_REPLACEMENTS:
                    fail("Candidate frontend asset collision would break cached clients")
            os.mkdir(staged_name, 0o755, dir_fd=staged_parent_fd)
            created = True
            staged_fd = open_child_dir(staged_parent_fd, staged_name)
            try:
                copy_tree(live_fd, staged_fd)
                overlay_tree(candidate_fd, staged_fd)
                staged_inventory = scan_tree(staged_fd)
                for rel, digest in candidate_inventory.items():
                    if not rel.endswith("/") and staged_inventory.get(rel) != digest:
                        fail("Prepared Staging frontend does not match the Candidate build")
                return live_inventory["index.html"], candidate_inventory["index.html"]
            finally:
                os.close(staged_fd)
        finally:
            os.close(live_fd)
            os.close(candidate_fd)
    except Exception:
        if created:
            try:
                remove_tree_at(staged_parent_fd, staged_name)
            except OSError:
                pass
        raise
    finally:
        os.close(live_parent_fd)
        os.close(candidate_parent_fd)
        os.close(staged_parent_fd)

def exchange_paths(first, second):
    first_parent, first_name = open_rooted(first)
    second_parent, second_name = open_rooted(second)
    try:
        if os.fstat(first_parent).st_dev != os.fstat(second_parent).st_dev:
            fail("atomic Staging frontend exchange requires one filesystem")
        libc = ctypes.CDLL(None, use_errno=True)
        renameat2 = getattr(libc, "renameat2", None)
        if renameat2 is None:
            fail("libc renameat2 is unavailable; refusing a non-atomic frontend switch")
        renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        renameat2.restype = ctypes.c_int
        result = renameat2(first_parent, os.fsencode(first_name), second_parent,
                           os.fsencode(second_name), RENAME_EXCHANGE)
        if result != 0:
            error = ctypes.get_errno()
            if error in (errno.ENOSYS, errno.EINVAL, errno.EOPNOTSUPP):
                fail("filesystem does not support atomic directory exchange")
            raise OSError(error, os.strerror(error))
        os.fsync(first_parent)
        if second_parent != first_parent:
            os.fsync(second_parent)
    finally:
        os.close(first_parent)
        os.close(second_parent)

def activate(live, staged, old_sha, candidate_sha):
    if not re.fullmatch(r"[a-f0-9]{64}", old_sha) or not re.fullmatch(r"[a-f0-9]{64}", candidate_sha):
        fail("frontend activation fingerprints are invalid")
    live_parent, live_name = open_rooted(live)
    staged_parent, staged_name = open_rooted(staged)
    try:
        live_fd, staged_fd = open_child_dir(live_parent, live_name), open_child_dir(staged_parent, staged_name)
        try:
            if sha256_named_file(live_fd, "index.html") != old_sha:
                fail("active Staging frontend changed after preparation")
            if sha256_named_file(staged_fd, "index.html") != candidate_sha:
                fail("prepared Candidate frontend changed after preparation")
        finally:
            os.close(live_fd)
            os.close(staged_fd)
    finally:
        os.close(live_parent)
        os.close(staged_parent)
    exchange_paths(live, staged)
    live_parent, live_name = open_rooted(live)
    staged_parent, staged_name = open_rooted(staged)
    try:
        new_fd, old_fd = open_child_dir(live_parent, live_name), open_child_dir(staged_parent, staged_name)
        try:
            if sha256_named_file(new_fd, "index.html") != candidate_sha or sha256_named_file(old_fd, "index.html") != old_sha:
                exchange_paths(live, staged)
                fail("atomic frontend exchange readback failed; previous Staging frontend was restored")
        finally:
            os.close(new_fd)
            os.close(old_fd)
    finally:
        os.close(live_parent)
        os.close(staged_parent)

def rollback(live, staged, old_sha, candidate_sha):
    if not re.fullmatch(r"[a-f0-9]{64}", old_sha) or not re.fullmatch(r"[a-f0-9]{64}", candidate_sha):
        fail("frontend rollback fingerprints are invalid")
    live_parent, live_name = open_rooted(live)
    staged_parent, staged_name = open_rooted(staged)
    try:
        live_fd, staged_fd = open_child_dir(live_parent, live_name), open_child_dir(staged_parent, staged_name)
        try:
            if sha256_named_file(live_fd, "index.html") != candidate_sha:
                fail("Candidate frontend is not active; refusing a blind rollback")
            if sha256_named_file(staged_fd, "index.html") != old_sha:
                fail("previous Staging frontend rollback tree is not intact")
        finally:
            os.close(live_fd)
            os.close(staged_fd)
    finally:
        os.close(live_parent)
        os.close(staged_parent)
    exchange_paths(live, staged)
    parent_fd = open_directory_path(staged.parent)
    try:
        remove_tree_at(parent_fd, staged.name)
    finally:
        os.close(parent_fd)

def discard(live, staged, old_sha, candidate_sha):
    live_parent, live_name = open_rooted(live)
    staged_parent, staged_name = open_rooted(staged)
    try:
        live_fd, staged_fd = open_child_dir(live_parent, live_name), open_child_dir(staged_parent, staged_name)
        try:
            live_sha, staged_sha = sha256_named_file(live_fd, "index.html"), sha256_named_file(staged_fd, "index.html")
        finally:
            os.close(live_fd)
            os.close(staged_fd)
        if live_sha == candidate_sha and staged_sha == old_sha:
            exchange_paths(live, staged)
        elif not (live_sha == old_sha and staged_sha == candidate_sha):
            fail("frontend paths are not in a recognized prepared or exchanged state")
        remove_tree_at(staged_parent, staged_name)
    finally:
        os.close(live_parent)
        os.close(staged_parent)

def main():
    if os.geteuid() != 0:
        fail("this fixed-path helper must run as root")
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("prepare", "activate", "rollback", "discard"))
    parser.add_argument("old_sha", nargs="?")
    parser.add_argument("candidate_sha", nargs="?")
    args = parser.parse_args()
    if args.action == "prepare":
        if args.old_sha or args.candidate_sha:
            fail("prepare does not accept fingerprints")
        old_sha, candidate_sha = prepare(LIVE_DIST, CANDIDATE_DIST, NEXT_DIST)
        print(f"FRONTEND_PREPARE=PASS; old_index_sha256={old_sha}; candidate_index_sha256={candidate_sha}")
    else:
        if not args.old_sha or not args.candidate_sha:
            fail(f"{args.action} requires the two checked index fingerprints")
        if args.action == "activate":
            activate(LIVE_DIST, NEXT_DIST, args.old_sha, args.candidate_sha)
            print("FRONTEND_SWAP=ACTIVE; Nginx document-root path unchanged; no reload performed")
        elif args.action == "rollback":
            rollback(LIVE_DIST, NEXT_DIST, args.old_sha, args.candidate_sha)
            print("FRONTEND_ROLLBACK=PASS; previous Staging static tree restored atomically")
        else:
            discard(LIVE_DIST, NEXT_DIST, args.old_sha, args.candidate_sha)
            print("FRONTEND_PREPARE_DISCARDED=PASS; active Staging frontend unchanged")
    return 0

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"STAGING_FRONTEND_SWAP=FAIL; {exc}", file=sys.stderr)
        raise SystemExit(1)
