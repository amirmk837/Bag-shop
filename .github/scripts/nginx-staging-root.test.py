#!/usr/bin/env python3
import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("nginx-staging-root.py")
SPEC = importlib.util.spec_from_file_location("nginx_staging_root", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

class NginxStagingRootTests(unittest.TestCase):
    def setUp(self):
        self.live = MODULE.LIVE_ROOT
        self.candidate = MODULE.CANDIDATE_ROOT

    def fixture(self):
        return f'''http {{
  server {{
    listen 443 ssl;
    server_name staging.persoona.ir;
    root {self.live};

    location /.well-known/acme-challenge/ {{
      root /var/www/letsencrypt;
    }}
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

    def test_only_exact_tls_vhost_server_root_changes(self):
        original = self.fixture()
        updated, previous = MODULE.transform_config(original)
        self.assertEqual(previous, "LIVE")
        self.assertIn(f"root {self.candidate};", updated)
        self.assertIn("root /var/www/letsencrypt;", updated)
        self.assertIn("root /var/www/api-static;", updated)
        self.assertIn("try_files $uri $uri/ /index.html;", updated)

    def test_conf_d_file_without_http_wrapper_is_supported(self):
        original = self.fixture()
        conf_d = "".join(original.splitlines(keepends=True)[1:-1])
        updated, previous = MODULE.transform_config(conf_d)
        self.assertEqual(previous, "LIVE")
        self.assertIn(f"root {self.candidate};", updated)
        self.assertIn("root /var/www/letsencrypt;", updated)

    def test_candidate_root_is_idempotent(self):
        original = self.fixture().replace(self.live, self.candidate)
        updated, state = MODULE.transform_config(original)
        self.assertEqual(state, "CANDIDATE")
        self.assertEqual(updated, original)

    def test_fixed_web_current_pointer_root_is_supported_for_release_switch(self):
        original = self.fixture()
        updated, previous = MODULE.transform_config(
            original,
            target_root="/var/www/persoona-staging-web-current",
            extra_root="/var/www/persoona-staging-web-current",
        )
        self.assertEqual(previous, "LIVE")
        self.assertIn("root /var/www/persoona-staging-web-current;", updated)
        state, _, root = MODULE.inspect_config(
            updated,
            extra_root="/var/www/persoona-staging-web-current",
        )
        self.assertEqual(state, "WEB_CURRENT")
        self.assertEqual(root, "/var/www/persoona-staging-web-current")
        unchanged, state = MODULE.transform_config(
            updated,
            target_root="/var/www/persoona-staging-web-current",
            extra_root="/var/www/persoona-staging-web-current",
        )
        self.assertEqual(state, "WEB_CURRENT")
        self.assertEqual(unchanged, updated)

    def test_unexpected_root_fails_closed(self):
        original = self.fixture().replace(self.live, "/var/www/persoona/front-end/dist")
        with self.assertRaises(ValueError):
            MODULE.transform_config(original)

    def test_duplicate_tls_vhosts_fail_closed(self):
        original = self.fixture()
        duplicate = original[:-2] + f'''  server {{
    listen 443 ssl;
    server_name staging.persoona.ir;
    root {self.live};
  }}
}}
'''
        with self.assertRaises(ValueError):
            MODULE.transform_config(duplicate)

    def test_http_only_vhost_is_not_accepted(self):
        original = self.fixture().replace("listen 443 ssl;", "listen 80;")
        with self.assertRaises(ValueError):
            MODULE.transform_config(original)

if __name__ == "__main__":
    unittest.main()
