#!/usr/bin/env python3
import importlib.util
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from datetime import datetime, timezone
from unittest.mock import patch

SCRIPT = Path(__file__).with_name("switch-staging-web-root.py")
SPEC = importlib.util.spec_from_file_location("persoona_switch_staging_web", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

class WebReleaseSwitchTests(unittest.TestCase):
    def setUp(self):
        self.temp = Path(tempfile.mkdtemp(prefix="persoona-web-switch-test-"))
        self.addCleanup(lambda: __import__("shutil").rmtree(self.temp, ignore_errors=True))
        sleep_patcher = patch.object(MODULE.time, "sleep", return_value=None)
        sleep_patcher.start()
        self.addCleanup(sleep_patcher.stop)
        self.releases = self.temp / "releases"
        self.releases.mkdir()
        self.live_upload_root = self.temp / "persistent-uploads"
        self.live_upload_root.mkdir()
        self.web_current = self.temp / "web-current"
        self.api_current = self.temp / "api-current"
        self.live_dist = self.temp / "live" / "front-end" / "dist"
        self.live_dist.mkdir(parents=True)
        (self.live_dist / "index.html").write_text("<html>old live</html>", encoding="utf-8")
        self.config = self.temp / "nginx" / "persoona-staging.conf"
        self.config.parent.mkdir()
        self.config.write_text(self.fixture(), encoding="utf-8")
        os.chmod(self.config, 0o644)
        self.snapshot_root = self.temp / "backups" / "web"
        self.nginx = Path("/fake/nginx")
        self.systemctl = Path("/fake/systemctl")
        self.curl = Path("/fake/curl")
        self.proc_root = self.temp / "proc"
        self.proc_root.mkdir()
        (self.proc_root / "stat").write_text("btime 1000000\n", encoding="ascii")
        self.nginx_log_root = self.temp / "nginx-logs"
        self.nginx_log_root.mkdir()
        self.nginx_error_log = self.nginx_log_root / "error.log"
        self.runtime_root = self.temp / "run"
        self.runtime_root.mkdir()
        self.pid_file = self.runtime_root / "nginx.pid"
        self.pid_file.write_text("4321\n", encoding="ascii")
        self.make_proc_process(4321, 1, "nginx: master process /fake/nginx -c /etc/nginx/nginx.conf", start_ticks=100)
        self.make_proc_process(4322, 4321, "nginx: worker process", start_ticks=200)
        self.paths = {
            "releases_root": self.releases,
            "live_upload_root": self.live_upload_root,
            "web_current": self.web_current,
            "api_current": self.api_current,
            "live_dist": self.live_dist,
            "config": self.config,
            "snapshot_root": self.snapshot_root,
            "nginx": self.nginx,
            "systemctl": self.systemctl,
            "curl": self.curl,
            "proc_root": self.proc_root,
            "runtime_root": self.runtime_root,
            "nginx_log_root": self.nginx_log_root,
        }
        self.sha_a = "a" * 40
        self.sha_b = "b" * 40
        self.release_a = self.make_release(self.sha_a)
        self.release_b = self.make_release(self.sha_b)
        self.api_current.symlink_to(self.release_a["backend"], target_is_directory=True)
        self.reloads = 0

    def make_proc_process(self, pid, ppid, title, start_ticks=1000):
        process = self.proc_root / str(pid)
        process.mkdir()
        stat_fields = ["S", str(ppid)] + ["0"] * 17 + [str(start_ticks)]
        (process / "stat").write_text(f"{pid} (nginx) " + " ".join(stat_fields), encoding="utf-8")
        (process / "cmdline").write_bytes(title.encode("utf-8"))
        (process / "exe").symlink_to(str(self.nginx))

    def fixture(self):
        return f'''pid /run/nginx.pid;\nhttp {{
  server {{
    listen 443 ssl;
    server_name staging.persoona.ir;
    root {self.live_dist};

    location / {{
      try_files $uri $uri/ /index.html;
    }}
  }}
  server {{
    listen 443 ssl;
    server_name staging-api.persoona.ir;
    root /var/www/api-static;
  }}
}}
'''

    def make_release(self, sha):
        root = self.releases / sha
        backend = root / "back-end"
        prisma = backend / "prisma" / "migrations"
        public_root = backend / "public"
        dist = root / "front-end" / "dist"
        prisma.mkdir(parents=True)
        public_root.mkdir(parents=True)
        (public_root / "uploads").symlink_to(self.live_upload_root, target_is_directory=True)
        dist.mkdir(parents=True)
        (backend / "package.json").write_text("{}\n", encoding="utf-8")
        (backend / "prisma" / "schema.prisma").write_text("datasource db {}\n", encoding="utf-8")
        (prisma / "migration_lock.toml").write_text('provider = "postgresql"\n', encoding="utf-8")
        (dist / "index.html").write_text("<html>release " + sha[0] + "</html>", encoding="utf-8")
        vite_sha = "f" * 40
        frontend_marker = {
            "schemaVersion": 1,
            "environment": "STAGING",
            "sourceCommit": sha,
            "viteConfigBlobSha": vite_sha,
            "siteOrigin": "https://staging.persoona.ir",
            "apiOrigin": "https://staging-api.persoona.ir/api",
            "paymentFlowReady": True,
            "serverLivePaymentsAllowed": False,
        }
        (dist / "persoona-staging-build.json").write_text(json.dumps(frontend_marker), encoding="utf-8")
        marker = {
            "version": 1,
            "status": "PREPARED",
            "immutable": True,
            "sourceCommit": sha,
            "releaseRoot": str(root),
            "databaseName": "persoona_staging",
            "backendDirectory": "back-end",
            "frontendBuildDirectory": "front-end/dist",
            "sourceBundleSha256": "c" * 64,
            "frontend": {
                "siteOrigin": "https://staging.persoona.ir",
                "apiOrigin": "https://staging-api.persoona.ir/api",
                "paymentFlowReady": True,
                "serverLivePaymentsAllowed": False,
                "viteConfigBlobSha": vite_sha,
            },
        }
        (root / ".persoona-release.json").write_text(json.dumps(marker), encoding="utf-8")
        for directory in [root, backend, backend / "prisma", prisma, public_root, root / "front-end", dist]:
            os.chmod(directory, 0o555)
        for file in [
            backend / "package.json", backend / "prisma" / "schema.prisma",
            prisma / "migration_lock.toml", dist / "index.html",
            dist / "persoona-staging-build.json", root / ".persoona-release.json",
        ]:
            os.chmod(file, 0o444)
        return {"sha": sha, "root": root, "backend": backend, "dist": dist,
                "indexSha256": MODULE.hash_file(dist / "index.html")}

    def runner(self, command, args, timeout=30):
        command = str(command)
        args = [str(x) for x in args]
        if command == str(self.nginx) and args == ["-T"]:
            return "# configuration file " + str(self.config) + ":\n" + self.config.read_text(encoding="utf-8")
        if command == str(self.nginx) and args == ["-t"]:
            return "nginx: configuration file syntax is ok"
        if command == str(self.systemctl) and args == ["reload", "nginx.service"]:
            self.reloads += 1
            return ""
        if command == str(self.systemctl) and args == ["show", "nginx.service", "--property=ActiveState", "--value"]:
            return "active"
        if command == str(self.systemctl) and args == ["show", "nginx.service", "--property=ActiveState,MainPID,ReloadResult,FragmentPath,ExecMainStartTimestamp,ExecReload,ExecStart,PIDFile,Type"]:
            return "\n".join([
                "ActiveState=active",
                "MainPID=4321",
                "ReloadResult=success",
                "FragmentPath=/usr/lib/systemd/system/nginx.service",
                "ExecMainStartTimestamp=Thu 2026-12-31 00:00:00 UTC",
                "ExecReload={ path=/fake/nginx ; argv[]=/fake/nginx -s reload -c /etc/nginx/nginx.conf ; ignore_errors=no }",
                "ExecStart={ path=/fake/nginx ; argv[]=/fake/nginx -c /etc/nginx/nginx.conf ; ignore_errors=no }",
                "PIDFile=/run/nginx.pid",
                "Type=forking",
            ])
        if command == str(self.curl):
            output = Path(args[args.index("-o") + 1])
            output.write_bytes((self.live_dist / "index.html").read_bytes())
            return "200"
        raise AssertionError("Unexpected host command in test: " + command + " " + str(args))

    def test_served_index_verifier_reports_expected_and_actual_sha256_on_mismatch(self):
        expected = b"<html>immutable release</html>"
        actual = b"<html>stale live response</html>"
        release = {"sha": None, "indexSha256": __import__("hashlib").sha256(expected).hexdigest(),
                   "indexSizeBytes": len(expected)}

        def response_runner(command, args, timeout=30):
            output = Path(args[args.index("-o") + 1])
            output.write_bytes(actual)
            return "200\t127.0.0.1\ttext/html\t" + str(len(actual))

        with self.assertRaisesRegex(RuntimeError, "expected_sha256=.*actual_sha256=.*actual_bytes="):
            MODULE.verify_served_release(release, response_runner, self.curl)

    def test_served_index_verifier_distinguishes_http_status_from_hash_mismatch(self):
        expected = b"<html>immutable release</html>"
        release = {"sha": None, "indexSha256": __import__("hashlib").sha256(expected).hexdigest(),
                   "indexSizeBytes": len(expected)}

        def response_runner(command, args, timeout=30):
            output = Path(args[args.index("-o") + 1])
            output.write_bytes(b"not found")
            return "404\t127.0.0.1\ttext/html\t9"

        with self.assertRaisesRegex(RuntimeError, "HTTP status.*http_status=404"):
            MODULE.verify_served_release(release, response_runner, self.curl)

    def test_effective_nginx_verification_rejects_duplicate_tls_vhost_in_nginx_dump(self):
        duplicate = self.fixture() + f"""
server {{
  listen 443 ssl;
  server_name staging.persoona.ir;
  root {self.live_dist};
}}
"""
        def duplicate_runner(command, args, timeout=30):
            if str(command) == str(self.nginx) and args == ["-T"]:
                return "# configuration file " + str(self.config) + ":\n" + duplicate
            if str(command) == str(self.nginx) and args == ["-t"]:
                return "syntax is ok"
            raise AssertionError("unexpected command")

        with self.assertRaisesRegex(RuntimeError, "exactly one TLS vhost"):
            MODULE.verify_effective_nginx(
                self.config, self.nginx, duplicate_runner, self.web_current, self.live_dist
            )

    def test_effective_nginx_verification_rejects_root_different_from_config_file(self):
        effective = self.fixture().replace(str(self.live_dist), str(self.web_current))
        def mismatched_runner(command, args, timeout=30):
            if str(command) == str(self.nginx) and args == ["-T"]:
                return "# configuration file " + str(self.config) + ":\n" + effective
            if str(command) == str(self.nginx) and args == ["-t"]:
                return "syntax is ok"
            raise AssertionError("unexpected command")

        with self.assertRaisesRegex(RuntimeError, "Effective Nginx TLS vhost does not match"):
            MODULE.verify_effective_nginx(
                self.config, self.nginx, mismatched_runner, self.web_current, self.live_dist
            )

    def test_served_index_probe_checks_root_and_direct_index_with_cache_bypass(self):
        expected = b"<html>release</html>"
        digest = __import__("hashlib").sha256(expected).hexdigest()
        release = {"sha": None, "indexSha256": digest, "indexSizeBytes": len(expected)}
        requested = []

        def response_runner(command, args, timeout=30):
            requested.append(args)
            output = Path(args[args.index("-o") + 1])
            output.write_bytes(expected)
            return "200\t127.0.0.1\ttext/html\t" + str(len(expected))

        MODULE.verify_served_release(release, response_runner, self.curl)
        self.assertEqual(len(requested), 2)
        urls = [args[-1] for args in requested]
        self.assertTrue(any("https://" + MODULE.SERVER_NAME + "/?" in url for url in urls))
        self.assertTrue(any("https://" + MODULE.SERVER_NAME + "/index.html?" in url for url in urls))
        for args in requested:
            self.assertIn("Cache-Control: no-cache", args)
            self.assertIn("Pragma: no-cache", args)

    def test_served_index_verifier_retries_transient_old_content_and_http_500(self):
        expected = b"<html>immutable release</html>"
        stale = b"<html>previous Live release</html>"
        digest = __import__("hashlib").sha256(expected).hexdigest()
        release = {"sha": None, "indexSha256": digest, "indexSizeBytes": len(expected)}
        counts = {"root": 0, "direct_index": 0}

        def response_runner(command, args, timeout=30):
            url = args[-1]
            route = "root" if "/?" in url else "direct_index"
            counts[route] += 1
            output = Path(args[args.index("-o") + 1])
            if counts[route] == 1:
                output.write_bytes(b"<html>temporary reload response</html>")
                return "500\t127.0.0.1\ttext/html\t" + str(output.stat().st_size)
            if counts[route] == 2:
                output.write_bytes(stale)
                return "200\t127.0.0.1\ttext/html\t" + str(len(stale))
            output.write_bytes(expected)
            return "200\t127.0.0.1\ttext/html\t" + str(len(expected))

        result = MODULE.verify_served_release(release, response_runner, self.curl)

        self.assertEqual(result["status"], "PASS")
        self.assertEqual(result["attempts"], 3)
        self.assertEqual(result["expectedSha256"], digest)
        self.assertEqual(set(result["indexRoutes"]), {"root", "direct_index"})
        self.assertEqual(result["indexRoutes"]["root"]["sha256"], digest)
        self.assertEqual(result["indexRoutes"]["direct_index"]["sha256"], digest)
        self.assertEqual(counts, {"root": 3, "direct_index": 3})

    def test_process_environment_parser_reads_nul_delimited_linux_environ(self):
        proc_root = self.temp / "proc-environment"
        environ_path = proc_root / "4321" / "environ"
        environ_path.parent.mkdir(parents=True)
        environ_path.write_bytes(
            b"NODE_ENV=production\0"
            b"STAGING_ENVIRONMENT=true\0"
            b"PORT=5001\0"
            b"ZARINPAL_SANDBOX=true\0"
            b"ZARINPAL_LIVE_PAYMENTS_ALLOWED=false\0"
            b"PAYMENT_CALLBACK_URL=https://staging-api.persoona.ir/api/payments/callback\0"
            b"DATABASE_URL=must-not-be-returned\0"
        )

        environment = MODULE.read_allowed_process_environment("4321", proc_root)

        self.assertEqual(environment, {
            "NODE_ENV": "production",
            "STAGING_ENVIRONMENT": "true",
            "PORT": "5001",
            "ZARINPAL_SANDBOX": "true",
            "ZARINPAL_LIVE_PAYMENTS_ALLOWED": "false",
            "PAYMENT_CALLBACK_URL": "https://staging-api.persoona.ir/api/payments/callback",
        })
        self.assertNotIn("DATABASE_URL", environment)

    def api_verifier(self, sha, releases_root, runner, api_current):
        self.assertEqual(sha, self.api_current.resolve().parent.name)
        self.assertEqual(Path(api_current), self.api_current)

    def served_verifier(self, release, runner, curl):
        if release.get("sha") is None:
            self.assertEqual(release["indexSha256"], MODULE.hash_file(self.live_dist / "index.html"))
        else:
            self.assertIn(release["sha"], [self.sha_a, self.sha_b])

    def switch(self, sha, served_verifier=None):
        return MODULE.switch_staging_web_release(
            sha,
            paths=self.paths,
            runner=self.runner,
            api_verifier=self.api_verifier,
            served_verifier=served_verifier or self.served_verifier,
        )

    def rollback(self, snapshot_id):
        return MODULE.rollback_staging_web_release(
            snapshot_id,
            paths=self.paths,
            runner=self.runner,
            api_verifier=self.api_verifier,
            served_verifier=self.served_verifier,
        )

    def test_release_resolver_accepts_exact_sandbox_release_and_rejects_live_flags(self):
        resolved = MODULE.resolve_release(self.sha_a, self.releases, self.live_upload_root)
        self.assertEqual(resolved["distRoot"], self.release_a["dist"])
        marker = json.loads((self.release_a["dist"] / "persoona-staging-build.json").read_text())
        marker["serverLivePaymentsAllowed"] = True
        os.chmod(self.release_a["dist"] / "persoona-staging-build.json", 0o644)
        (self.release_a["dist"] / "persoona-staging-build.json").write_text(json.dumps(marker))
        os.chmod(self.release_a["dist"] / "persoona-staging-build.json", 0o444)
        with self.assertRaises(RuntimeError):
            MODULE.resolve_release(self.sha_a, self.releases, self.live_upload_root)

    def test_web_activation_switches_only_exact_tls_vhost_and_records_snapshot(self):
        result = self.switch(self.sha_a)
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(result["releaseSha"], self.sha_a)
        self.assertEqual(self.web_current.resolve(), self.release_a["dist"])
        state, _, root = MODULE.inspect_root(self.config.read_text(), self.web_current, self.live_dist)
        self.assertEqual(state, "WEB_CURRENT")
        self.assertEqual(root, str(self.web_current))
        updated = self.config.read_text()
        self.assertIn("root /var/www/letsencrypt;", updated) if "letsencrypt" in updated else None
        self.assertIn("root /var/www/api-static;", updated)
        saved = json.loads((self.snapshot_root / result["snapshotId"] / "snapshot.json").read_text())
        self.assertEqual(saved["previousPointerExisted"], False)
        self.assertEqual(saved["previousNginxRoot"], "LIVE")
        self.assertEqual(saved["previousNginxRootPath"], str(self.live_dist))
        self.assertEqual(self.reloads, 1)

    def test_web_rollback_restores_live_document_root_and_removes_first_pointer(self):
        result = self.switch(self.sha_a)
        rolled = self.rollback(result["snapshotId"])
        self.assertEqual(rolled["status"], "ROLLBACK_PASS")
        self.assertFalse(self.web_current.is_symlink())
        state, _, root = MODULE.inspect_root(self.config.read_text(), self.web_current, self.live_dist)
        self.assertEqual(state, "LIVE")
        self.assertEqual(root, str(self.live_dist))
        self.assertEqual(self.reloads, 2)

    def test_second_web_release_can_be_rolled_back_to_prior_immutable_release(self):
        first = self.switch(self.sha_a)
        self.api_current.unlink()
        self.api_current.symlink_to(self.release_b["backend"], target_is_directory=True)
        second = self.switch(self.sha_b)
        self.assertEqual(self.web_current.resolve(), self.release_b["dist"])
        saved = json.loads((self.snapshot_root / second["snapshotId"] / "snapshot.json").read_text())
        self.assertEqual(saved["previousWebSha"], self.sha_a)
        rolled = self.rollback(second["snapshotId"])
        self.assertEqual(rolled["status"], "ROLLBACK_PASS")
        self.assertEqual(self.web_current.resolve(), self.release_a["dist"])
        self.assertIsNotNone(first["snapshotId"])

    def test_pointer_is_rolled_back_when_atomic_symlink_raises_after_replace(self):
        original_atomic_symlink = MODULE.atomic_symlink
        raised = False

        def replace_then_fail(pointer, target):
            nonlocal raised
            original_atomic_symlink(pointer, target)
            if pointer == self.web_current and not raised:
                raised = True
                raise RuntimeError("synthetic post-replace directory fsync failure")

        with patch.object(MODULE, "atomic_symlink", side_effect=replace_then_fail):
            with self.assertRaisesRegex(
                RuntimeError,
                "prior Staging frontend and Nginx config were restored.*post-replace directory fsync failure",
            ):
                self.switch(self.sha_a)

        self.assertTrue(raised)
        self.assertFalse(self.web_current.is_symlink())
        self.assertEqual(self.config.read_text(encoding="utf-8"), self.fixture())
        self.assertEqual(self.reloads, 1)

    def test_nginx_config_is_restored_when_atomic_write_raises_after_replace(self):
        original_atomic_write = MODULE.atomic_write_config
        calls = 0
        original_config = self.config.read_bytes()

        def replace_then_fail(content, config):
            nonlocal calls
            original_atomic_write(content, config)
            calls += 1
            if calls == 1:
                raise RuntimeError("synthetic post-replace config fsync failure")

        with patch.object(MODULE, "atomic_write_config", side_effect=replace_then_fail):
            with self.assertRaisesRegex(
                RuntimeError,
                "prior Staging frontend and Nginx config were restored.*post-replace config fsync failure",
            ):
                self.switch(self.sha_a)

        self.assertEqual(calls, 2)
        self.assertFalse(self.web_current.is_symlink())
        self.assertEqual(self.config.read_bytes(), original_config)
        self.assertEqual(self.reloads, 1)

    def test_web_activation_failure_restores_config_and_pointer(self):
        def fail_new_release(release, runner, curl):
            if release.get("sha") == self.sha_a:
                raise RuntimeError("synthetic web health failure")
            self.assertIsNone(release.get("sha"))
            self.assertEqual(release["indexSha256"], MODULE.hash_file(self.live_dist / "index.html"))
        original = self.config.read_text()
        with self.assertRaisesRegex(RuntimeError, "prior Staging frontend and Nginx config were restored"):
            self.switch(self.sha_a, served_verifier=fail_new_release)
        self.assertFalse(self.web_current.is_symlink())
        self.assertEqual(self.config.read_text(), original)
        self.assertEqual(self.reloads, 2)

    def test_web_switch_refuses_when_api_is_not_on_same_release(self):
        def reject_api(sha, releases_root, runner, api_current):
            raise RuntimeError("API release mismatch")
        with self.assertRaisesRegex(RuntimeError, "API release mismatch"):
            MODULE.switch_staging_web_release(
                self.sha_a, paths=self.paths, runner=self.runner,
                api_verifier=reject_api, served_verifier=self.served_verifier,
            )
        self.assertFalse(self.web_current.is_symlink())
        self.assertEqual(self.config.read_text(), self.fixture())

    def test_effective_location_inspector_reports_root_alias_and_redacts_proxy_targets(self):
        fixture = self.fixture().replace(
            "location / {",
            "location / {\n      root /var/www/persoona-staging/front-end/dist;",
        ).replace(
            "  }\n  server {\n    listen 443 ssl;\n    server_name staging-api.persoona.ir;",
            "    location = /index.html {\n      alias /var/www/persoona-staging/front-end/dist/index.html;\n    }\n    location ~ \\.php$ {\n      proxy_pass http://user:secret@upstream.internal;\n    }\n  }\n  server {\n    listen 443 ssl;\n    server_name staging-api.persoona.ir;",
        )

        result = MODULE.inspect_effective_location_overrides(fixture, self.web_current, self.live_dist)

        self.assertEqual(result["status"], "PARSED")
        self.assertIn(
            {"location": "/", "directive": "root", "value": "/var/www/persoona-staging/front-end/dist"},
            result["overrides"],
        )
        self.assertIn(
            {"location": "= /index.html", "directive": "alias", "value": "/var/www/persoona-staging/front-end/dist/index.html"},
            result["overrides"],
        )
        self.assertIn(
            {"location": "~ \\.php$", "directive": "proxy_pass", "value": "<configured>"},
            result["overrides"],
        )
        self.assertNotIn("secret", json.dumps(result))

    def test_nginx_file_serving_policy_reports_inherited_cache_and_server_directives(self):
        dump = "# configuration file /etc/nginx/nginx.conf:\n" + self.fixture().replace(
            "http {",
            "http {\n"
            "  sendfile on;\n"
            "  open_file_cache max=1000 inactive=20s;\n"
            "  open_file_cache_valid 30s;\n"
            "  open_file_cache_min_uses 2;\n",
        )

        result = MODULE.inspect_nginx_file_serving_policy(dump, self.web_current, self.live_dist)

        self.assertEqual(result["status"], "PARSED")
        self.assertIn(
            {"scope": "http", "directive": "sendfile", "value": "on", "source": "/etc/nginx/nginx.conf"},
            result["httpDirectives"],
        )
        self.assertIn(
            {"scope": "http", "directive": "open_file_cache", "value": "max=1000 inactive=20s", "source": "/etc/nginx/nginx.conf"},
            result["httpDirectives"],
        )
        self.assertIn(
            {"scope": "http", "directive": "open_file_cache_valid", "value": "30s", "source": "/etc/nginx/nginx.conf"},
            result["httpDirectives"],
        )
        self.assertIn(
            {"scope": "server", "directive": "root", "value": str(self.live_dist)},
            result["stagingServerDirectives"],
        )
        self.assertIn(
            {"scope": "location", "directive": "try_files", "value": "$uri $uri/ /index.html", "location": "/"},
            result["stagingServerDirectives"],
        )

    def test_nginx_runtime_reports_actual_reload_mechanism_and_worker_generations(self):
        result = MODULE.inspect_nginx_runtime(self.paths, self.runner)

        self.assertEqual(result["status"], "READ")
        self.assertEqual(result["reloadResult"], "success")
        self.assertEqual(result["execReloadPath"], "/fake/nginx")
        self.assertEqual(result["reloadMechanism"], "NGINX_RELOAD_SIGNAL")
        self.assertEqual(result["execStartConfigPath"], "/etc/nginx/nginx.conf")
        self.assertEqual(result["execReloadConfigPath"], "/etc/nginx/nginx.conf")
        self.assertEqual(result["nginxConfigPidFile"], "/run/nginx.pid")
        self.assertEqual(result["systemdPidFile"], "/run/nginx.pid")
        self.assertTrue(result["nginxAndSystemdPidFileMatch"])
        self.assertEqual(result["pidFileValue"], "4321")
        self.assertTrue(result["pidFileMatchesMainPid"])
        self.assertTrue(result["reloadTargetCoherent"])
        self.assertEqual(result["masterConfigPath"], "/etc/nginx/nginx.conf")
        self.assertTrue(result["masterConfigMatchesExecReload"])
        self.assertEqual(result["workerCount"], 1)
        self.assertEqual(result["workerProcesses"], [{
            "pid": "4322",
            "startTicksSinceBoot": "200",
            "executableMatchesPinned": True,
            "startedAfterMasterStart": True,
            "startTimeUtc": "1970-01-12T13:46:42+00:00",
            "startedAfterSnapshot": None,
        }])

    def test_nginx_runtime_reports_worker_generation_relative_to_master_and_snapshot(self):
        snapshot = datetime.fromtimestamp(1000003, timezone.utc).isoformat()

        result = MODULE.inspect_nginx_runtime(self.paths, self.runner, snapshot)

        self.assertEqual(result["masterStartTicksSinceBoot"], "100")
        self.assertEqual(result["workerGenerationAfterMasterStart"], True)
        self.assertEqual(result["workersStartedAfterSnapshot"], 0)
        self.assertEqual(result["workerProcesses"][0]["startedAfterMasterStart"], True)
        self.assertFalse(result["workerProcesses"][0]["startedAfterSnapshot"])
        self.assertTrue(result["masterStartTimeUtc"].startswith("1970-01-12T13:46:"))

    def test_nginx_reload_log_evidence_is_bounded_to_snapshot_and_redacts_request_identity(self):
        snapshot_time = datetime.now(timezone.utc).replace(microsecond=0)
        local_time = snapshot_time.astimezone()
        stamp = local_time.strftime("%Y/%m/%d %H:%M:%S")
        old_stamp = datetime.fromtimestamp(snapshot_time.timestamp() - 3600).astimezone().strftime("%Y/%m/%d %H:%M:%S")
        content = (
            f"error_log {self.nginx_error_log};\n"
            + self.fixture()
        )
        self.nginx_error_log.write_text(
            f'{stamp} [notice] 4321#4321: signal 1 (SIGHUP) received, reconfiguring\n'
            f'{stamp} [emerg] 4321#4321: open() "/var/www/persoona-staging-web-current/index.html" failed (13: Permission denied), client: 198.51.100.8\n'
            f'{old_stamp} [error] 4321#4321: old unrelated error\n',
            encoding="utf-8",
        )

        result = MODULE.inspect_nginx_transition_log_evidence(
            content, snapshot_time.isoformat(), self.nginx_log_root
        )

        self.assertEqual(result["status"], "READ")
        self.assertEqual(result["eventCount"], 2)
        self.assertIn("reconfiguring", result["events"][0]["message"])
        self.assertIn("Permission denied", result["events"][1]["message"])
        self.assertNotIn("198.51.100.8", json.dumps(result))
        self.assertEqual(result["filesRead"], ["error.log"])

    def test_nginx_runtime_flags_pid_file_that_does_not_identify_systemd_master(self):
        self.pid_file.write_text("9999\n", encoding="ascii")

        result = MODULE.inspect_nginx_runtime(self.paths, self.runner)

        self.assertEqual(result["pidFileValue"], "9999")
        self.assertFalse(result["pidFileMatchesMainPid"])
        self.assertFalse(result["reloadTargetCoherent"])

    def test_nginx_runtime_flags_reload_command_using_a_different_config(self):
        def mismatched_runner(command, args, timeout=30):
            if str(command) == str(self.systemctl) and args and args[0] == "show":
                output = self.runner(command, args, timeout)
                return output.replace(
                    "-s reload -c /etc/nginx/nginx.conf",
                    "-s reload -c /etc/nginx/alternate.conf",
                )
            return self.runner(command, args, timeout)

        result = MODULE.inspect_nginx_runtime(self.paths, mismatched_runner)

        self.assertEqual(result["execStartConfigPath"], "/etc/nginx/nginx.conf")
        self.assertEqual(result["execReloadConfigPath"], "/etc/nginx/alternate.conf")
        self.assertFalse(result["reloadAndStartConfigMatch"])
        self.assertFalse(result["reloadTargetCoherent"])

    def test_inspection_reports_snapshot_candidate_hash_routes_and_nginx_processes_read_only(self):
        self.config.write_text(
            self.fixture().replace(
                "location / {",
                "location / {\n      root /var/www/persoona-staging/front-end/dist;",
            ),
            encoding="utf-8",
        )
        activated = self.switch(self.sha_a)
        config_before = self.config.read_bytes()
        pointer_before = os.readlink(self.web_current)
        reloads_before = self.reloads

        report = MODULE.inspect_staging_web_release(
            activated["snapshotId"],
            paths=self.paths,
            runner=self.runner,
            served_verifier=self.served_verifier,
        )

        self.assertEqual(report["candidateRelease"]["status"], "VERIFIED")
        self.assertEqual(report["candidateRelease"]["sha"], self.sha_a)
        self.assertEqual(report["candidateRelease"]["indexSha256"], self.release_a["indexSha256"])
        self.assertEqual(report["nginxLocationOverrides"]["status"], "PARSED")
        self.assertIn(
            {"location": "/", "directive": "root", "value": "/var/www/persoona-staging/front-end/dist"},
            report["nginxLocationOverrides"]["overrides"],
        )
        self.assertEqual(report["nginxRuntime"]["reloadResult"], "success")
        self.assertTrue(report["nginxRuntime"]["masterExecutableMatchesPinned"])
        self.assertEqual(report["nginxRuntime"]["workerCount"], 1)
        self.assertEqual(report["nginxRuntime"]["reloadMechanism"], "NGINX_RELOAD_SIGNAL")
        self.assertTrue(report["nginxRuntime"]["reloadTargetCoherent"])
        self.assertEqual(report["nginxRuntime"]["workerProcesses"][0]["startTicksSinceBoot"], "200")
        self.assertEqual(report["nginxFileServingPolicy"]["status"], "PARSED")
        self.assertEqual(self.config.read_bytes(), config_before)
        self.assertEqual(os.readlink(self.web_current), pointer_before)
        self.assertEqual(self.reloads, reloads_before)

    def test_web_inspection_reports_snapshot_and_live_state_without_mutation(self):
        activated = self.switch(self.sha_a)
        config_before = self.config.read_bytes()
        pointer_before = os.readlink(self.web_current)
        reloads_before = self.reloads

        report = MODULE.inspect_staging_web_release(
            activated["snapshotId"],
            paths=self.paths,
            runner=self.runner,
            served_verifier=self.served_verifier,
        )

        self.assertEqual(report["status"], "INSPECTED")
        self.assertEqual(report["snapshotActivatedReleaseSha"], self.sha_a)
        self.assertEqual(report["currentPointer"]["status"], "PRESENT")
        self.assertEqual(report["currentPointer"]["sha"], self.sha_a)
        self.assertEqual(report["nginxConfig"]["rootState"], "WEB_CURRENT")
        self.assertEqual(report["effectiveNginx"]["status"], "PASS")
        self.assertEqual(report["nginxService"]["activeState"], "active")
        self.assertEqual(report["servedFrontend"]["status"], "PASS")
        self.assertEqual(self.config.read_bytes(), config_before)
        self.assertEqual(os.readlink(self.web_current), pointer_before)
        self.assertEqual(self.reloads, reloads_before)

    def test_web_activation_reports_original_and_rollback_failure_stages(self):
        def fail_both_frontends(release, runner, curl):
            if release.get("sha") == self.sha_a:
                raise RuntimeError("new frontend probe failed")
            raise RuntimeError("restored frontend probe failed")

        with self.assertRaisesRegex(
            RuntimeError,
            "failed during verify the frontend actually served by Staging: new frontend probe failed; "
            "automatic rollback failed during verify the previously served Staging frontend: "
            "restored frontend probe failed",
        ):
            self.switch(self.sha_a, served_verifier=fail_both_frontends)

    def test_web_rollback_rejects_modified_nginx_snapshot(self):
        result = self.switch(self.sha_a)
        snapshot = self.snapshot_root / result["snapshotId"] / "nginx.conf"
        snapshot.write_text("changed", encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "snapshot checksum failed"):
            MODULE.load_snapshot(self.paths, result["snapshotId"])

    def test_pointer_rejects_unapproved_symlink_target(self):
        other = self.temp / "outside"
        other.mkdir()
        self.web_current.symlink_to(other, target_is_directory=True)
        with self.assertRaises(RuntimeError):
            MODULE.read_pointer(self.web_current, self.releases)

if __name__ == "__main__":
    unittest.main()
