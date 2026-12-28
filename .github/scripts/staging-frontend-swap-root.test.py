import importlib.util
import pathlib
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).with_name("staging-frontend-swap-root.py")
SPEC = importlib.util.spec_from_file_location("staging_frontend_swap_root", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

def write(path: pathlib.Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")

class FrontendSwapTests(unittest.TestCase):
    def make_layout(self, root: pathlib.Path):
        live = root / "front-end" / "dist"
        candidate = root / "candidate" / "dist"
        staged = root / "front-end" / ".persoona-candidate-dist-next"
        write(live / "index.html", "old-index")
        write(live / "persoona-staging-build.json", '{"environment":"OLD"}')
        write(live / "assets" / "old.js", "old-asset")
        write(candidate / "index.html", "candidate-index")
        write(candidate / "persoona-staging-build.json", '{"environment":"STAGING"}')
        write(candidate / "assets" / "new.js", "candidate-asset")
        return live, candidate, staged

    def test_prepare_preserves_old_assets_and_adds_candidate_assets(self):
        with tempfile.TemporaryDirectory() as tmp:
            live, candidate, staged = self.make_layout(pathlib.Path(tmp))
            old_sha, candidate_sha = MODULE.prepare(live, candidate, staged)
            self.assertNotEqual(old_sha, candidate_sha)
            self.assertEqual((staged / "index.html").read_text(), "candidate-index")
            self.assertEqual((staged / "assets" / "old.js").read_text(), "old-asset")
            self.assertEqual((staged / "assets" / "new.js").read_text(), "candidate-asset")

    def test_activate_and_rollback_are_atomic_directory_exchanges(self):
        with tempfile.TemporaryDirectory() as tmp:
            live, candidate, staged = self.make_layout(pathlib.Path(tmp))
            old_sha, candidate_sha = MODULE.prepare(live, candidate, staged)
            MODULE.activate(live, staged, old_sha, candidate_sha)
            self.assertEqual((live / "index.html").read_text(), "candidate-index")
            self.assertEqual((staged / "index.html").read_text(), "old-index")
            MODULE.rollback(live, staged, old_sha, candidate_sha)
            self.assertEqual((live / "index.html").read_text(), "old-index")
            self.assertEqual((staged / "index.html").read_text(), "candidate-index")

    def test_discard_removes_prepared_candidate_without_switching_live_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            live, candidate, staged = self.make_layout(pathlib.Path(tmp))
            old_sha, candidate_sha = MODULE.prepare(live, candidate, staged)
            MODULE.discard(live, staged, old_sha, candidate_sha)
            self.assertFalse(staged.exists())
            self.assertEqual((live / "index.html").read_text(), "old-index")

    def test_discard_recovers_an_exchange_that_was_not_confirmed(self):
        with tempfile.TemporaryDirectory() as tmp:
            live, candidate, staged = self.make_layout(pathlib.Path(tmp))
            old_sha, candidate_sha = MODULE.prepare(live, candidate, staged)
            MODULE.exchange_paths(live, staged)
            MODULE.discard(live, staged, old_sha, candidate_sha)
            self.assertFalse(staged.exists())
            self.assertEqual((live / "index.html").read_text(), "old-index")

    def test_prepare_rejects_conflicting_hashed_asset_names(self):
        with tempfile.TemporaryDirectory() as tmp:
            live, candidate, staged = self.make_layout(pathlib.Path(tmp))
            write(live / "assets" / "same.js", "old-code")
            write(candidate / "assets" / "same.js", "different-code")
            with self.assertRaises(RuntimeError):
                MODULE.prepare(live, candidate, staged)
            self.assertFalse(staged.exists())
            self.assertEqual((live / "index.html").read_text(), "old-index")

    def test_prepare_rejects_symlinked_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            live, candidate, staged = self.make_layout(pathlib.Path(tmp))
            (candidate / "assets" / "bad.js").symlink_to(candidate / "assets" / "new.js")
            with self.assertRaises(RuntimeError):
                MODULE.prepare(live, candidate, staged)
            self.assertFalse(staged.exists())

    def test_rollback_refuses_when_candidate_is_not_active(self):
        with tempfile.TemporaryDirectory() as tmp:
            live, candidate, staged = self.make_layout(pathlib.Path(tmp))
            old_sha, candidate_sha = MODULE.prepare(live, candidate, staged)
            with self.assertRaises(RuntimeError):
                MODULE.rollback(live, staged, old_sha, candidate_sha)
            self.assertEqual((live / "index.html").read_text(), "old-index")

if __name__ == "__main__":
    unittest.main()
