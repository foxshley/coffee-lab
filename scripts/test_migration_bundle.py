import hashlib
import unittest

from migration_bundle import identifier, parse_fingerprints


class BundleTest(unittest.TestCase):
    def test_identifier_rejects_untrusted_sql(self):
        self.assertEqual(identifier("coffee_lab"), "coffee_lab")
        for name in ("x;drop database y", "foo.bar", "-h", "", "FOO", "a" * 64):
            with self.assertRaises(ValueError):
                identifier(name)

    def test_hash_empty_tables_and_rows_without_record_output(self):
        fp = parse_fingerprints(
            [b'brews\t{"id": 1}\\n\n', b'brews\t{"id": 2}\n'], ["brews", "recipes"]
        )
        self.assertEqual(fp["brews"]["rows"], 2)
        self.assertEqual(fp["recipes"]["rows"], 0)
        self.assertEqual(fp["recipes"]["sha256"], hashlib.sha256(b"").hexdigest())
        self.assertEqual(len(fp["brews"]["sha256"]), 64)

    def test_stream_rejects_unknown_or_incomplete_rows(self):
        for row in (b"unknown\t{}\n", b"brews\t{}", b"brews {}\n"):
            with self.assertRaises(ValueError):
                parse_fingerprints([row], ["brews"])


if __name__ == "__main__":
    unittest.main()
