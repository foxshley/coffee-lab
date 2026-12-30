import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import build_release


class BuildReleaseTest(unittest.TestCase):
    def test_stage_only_allowed_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repository"
            root.mkdir()
            context = Path(tmp) / "context"
            context.mkdir()
            for name in build_release.FILES + (
                "lib/example.ex",
                "assets/src/example.ts",
                "assets/src/example.svelte",
                "assets/src/example.test.mjs",
                "assets/js/legacy.mjs",
                "priv/repo/migrations/example.exs",
                ".env",
                ".env.tunnel-profiles/private.yaml",
                "_build/prod/secret.beam",
                "assets/node_modules/example.js",
                "priv/static/assets/js/app.js.gz",
                "priv/static/private.key",
                "priv/static/cache_manifest.json",
                "lib/private.dump",
                "lib/.env.ex",
                "priv/recipes/private-brew.json",
            ):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("synthetic fixture")
            with patch.object(build_release, "ROOT", root):
                build_release.stage(context)
            actual = {str(p.relative_to(context)) for p in context.rglob("*") if p.is_file()}
            self.assertEqual(
                actual,
                set(build_release.FILES)
                | {
                    "lib/example.ex",
                    "assets/src/example.ts",
                    "assets/src/example.svelte",
                    "priv/repo/migrations/example.exs",
                },
            )

    def test_symlink_in_allowed_tree_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repository"
            root.mkdir()
            context = Path(tmp) / "context"
            context.mkdir()
            for name in build_release.FILES:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("synthetic fixture")
            (root / ".env").write_text("synthetic secret")
            (root / "lib").mkdir()
            (root / "lib/leak.ex").symlink_to(root / ".env")
            with patch.object(build_release, "ROOT", root):
                with self.assertRaisesRegex(ValueError, "symbolic link"):
                    build_release.stage(context)


if __name__ == "__main__":
    unittest.main()
