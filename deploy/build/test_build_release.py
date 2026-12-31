import os
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import build_release


class BuildReleaseTest(unittest.TestCase):
    def test_source_build_arguments_are_public_metadata_only(self):
        with patch.dict(
            os.environ,
            {
                "COFFEE_LAB_SOURCE_URL": "https://example.com/source.tar.gz",
                "COFFEE_LAB_REQUIRE_SOURCE": "1",
                "COFFEE_LAB_SECRET": "not-for-build",
            },
            clear=True,
        ):
            self.assertEqual(
                build_release.source_build_args(),
                [
                    "--build-arg",
                    "COFFEE_LAB_SOURCE_URL=https://example.com/source.tar.gz",
                    "--build-arg",
                    "COFFEE_LAB_REQUIRE_SOURCE=1",
                ],
            )

    def test_source_build_arguments_reject_credentials(self):
        with patch.dict(
            os.environ,
            {"COFFEE_LAB_SOURCE_URL": "https://owner:secret@example.com/source"},
            clear=True,
        ):
            with self.assertRaisesRegex(ValueError, "public HTTPS URL"):
                build_release.source_build_args()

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
                "priv/brews/private-actual-brew.json",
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

    def test_font_face_assets_are_allowed_in_both_release_contexts(self):
        """Keep packaged and hosted releases consistent with the shared typography."""
        css = (build_release.ROOT / "assets/css/fonts.css").read_text()
        font_names = re.findall(r"url\(['\"]?/fonts/([^)'\"]+)", css)
        self.assertTrue(font_names)
        docker_rules = (build_release.ROOT / ".dockerignore").read_text().splitlines()

        for name in font_names:
            path = f"priv/static/fonts/{name}"
            with self.subTest(font=name):
                self.assertTrue((build_release.ROOT / path).is_file())
                self.assertIn(path, build_release.FILES)
                self.assertIn(f"!{path}", docker_rules)

    def test_observation_contract_is_allowed_without_observation_data(self):
        path = "priv/brews/observation-v1.json"
        self.assertIn(path, build_release.FILES)
        docker_rules = (build_release.ROOT / ".dockerignore").read_text().splitlines()
        self.assertIn(f"!{path}", docker_rules)
        self.assertNotIn("!priv/brews/*.json", docker_rules)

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
