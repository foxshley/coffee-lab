import hashlib
import io
import tarfile
import tempfile
import unittest
from pathlib import Path

from install import check_members, stage_artifact, unpack_release, verify_sha256


class InstallArtifactTest(unittest.TestCase):
    def test_bad_paths_duplicate_links_and_bounds_rejected(self):
        for name in ("../secret", "/etc/passwd", "dir/../../evil", "foo\\bar"):
            with self.assertRaises(ValueError):
                check_members([(name, 0, True)])
        with self.assertRaises(ValueError):
            check_members([("bin/app", 1, True), ("./bin/app", 1, True)])
        with self.assertRaises(ValueError):
            check_members([("link", 0, False)])
        with self.assertRaises(ValueError):
            check_members([("big", 600 * 1024**2, True)])

    def test_checksum_mismatch_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "artifact"
            path.write_bytes(b"data")
            with self.assertRaises(ValueError):
                verify_sha256(path, "0" * 64)

    def test_atomic_stage_does_not_overwrite(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artifact = root / "artifact"
            artifact.write_bytes(b"valid")
            digest = hashlib.sha256(b"valid").hexdigest()

            def unpack(src, target):
                (target / "file").write_bytes(src.read_bytes())

            dest = stage_artifact(artifact, digest, root / "releases", unpack)
            self.assertEqual((dest / "file").read_bytes(), b"valid")
            self.assertEqual(stage_artifact(artifact, digest, root / "releases", unpack), dest)
            (dest / "file").write_bytes(b"damaged")
            with self.assertRaises(FileExistsError):
                stage_artifact(artifact, digest, root / "releases", unpack)
            (dest / "file").write_bytes(b"valid")
            (dest / ".archive-sha256").write_text("invalid")
            with self.assertRaises(FileExistsError):
                stage_artifact(artifact, digest, root / "releases", unpack)

    def test_failed_unpack_does_not_publish(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artifact = root / "bad.tar.gz"
            with tarfile.open(artifact, "w:gz") as tar:
                data = b"not an ELF"
                for name in ("bin/coffee_lab", "erts-test/bin/beam.smp"):
                    member = tarfile.TarInfo(name)
                    member.size = len(data)
                    member.mode = 0o755
                    tar.addfile(member, io.BytesIO(data))
            digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
            with self.assertRaises(ValueError):
                stage_artifact(artifact, digest, root / "releases", unpack_release)
            self.assertEqual(list((root / "releases").iterdir()), [])


if __name__ == "__main__":
    unittest.main()
