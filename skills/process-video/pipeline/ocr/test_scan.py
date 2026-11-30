"""Offline persistence and progress checks; no Paddle installation is needed."""
import io
import json
import os
import stat
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path

import scan


class ScanTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.manifest = self.directory / "frames.json"
        self.results = self.directory / "results.jsonl"
        self.progress = self.directory / "progress.jsonl"
        self.frames = [
            {"frame": 15, "path": str(self.directory / "first.jpg")},
            {"frame": 30, "path": str(self.directory / "second.jpg")},
        ]
        for frame in self.frames:
            Path(frame["path"]).touch()
        self.manifest.write_text(json.dumps(self.frames), encoding="utf8")
        self.stdout = io.StringIO()
        self.stderr = io.StringIO()

    @staticmethod
    def records(path):
        return [json.loads(line) for line in path.read_text().splitlines()]

    def execute(self, engine_factory):
        with redirect_stderr(self.stderr):
            return scan.main(
                [str(self.manifest), "--results", str(self.results),
                 "--progress", str(self.progress)],
                engine_factory=engine_factory,
                stdout=self.stdout,
            )

    def test_results_are_private_and_progress_contains_only_safe_fields(self):
        private_text = "private.person@example.com"

        class Engine:
            def ocr(self, _path, cls):
                print("model diagnostic")
                return [[([[1, 2], [11, 2], [11, 12], [1, 12]],
                          (private_text, 0.95))]]

        self.assertEqual(self.execute(Engine), 0)
        rows = self.records(self.results)
        self.assertEqual([row["frame"] for row in rows], [15, 30])
        self.assertEqual(rows[0]["rows"][0]["text"], private_text)
        progress = self.records(self.progress)
        self.assertEqual([row["stage"] for row in progress],
                         ["models-loading", "models-ready", "ocr", "ocr"])
        self.assertEqual([row["completed"] for row in progress], [0, 0, 1, 2])
        self.assertEqual([row["videoSeconds"] for row in progress[2:]], [0.5, 1])
        self.assertTrue(all(row["total"] == 2 for row in progress))
        for row in progress:
            self.assertTrue(all(isinstance(value, (int, float))
                                for key, value in row.items() if key != "stage"))
        self.assertEqual(self.stdout.getvalue(), self.progress.read_text())
        self.assertNotIn(private_text, self.stdout.getvalue() + self.stderr.getvalue())
        self.assertNotIn("model diagnostic", self.stdout.getvalue())
        self.assertIn("model diagnostic", self.stderr.getvalue())
        for path in [self.results, self.progress]:
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)

    def test_failure_preserves_completed_records_without_reporting_completion(self):
        owner = self

        class Engine:
            def ocr(self, path, cls):
                if path == owner.frames[1]["path"]:
                    # The preceding result and progress are readable before the
                    # next frame starts, not buffered until the scan finishes.
                    owner.assertEqual(len(owner.records(owner.results)), 1)
                    owner.assertEqual(owner.records(owner.progress)[-1]["completed"], 1)
                    raise RuntimeError("sensitive failure detail")
                return [None]

        self.assertEqual(self.execute(Engine), 1)
        self.assertEqual(self.records(self.results), [{"frame": 15, "rows": []}])
        self.assertEqual(self.records(self.progress)[-1]["completed"], 1)
        self.assertNotIn("sensitive failure detail",
                         self.stdout.getvalue() + self.stderr.getvalue())

    def test_model_failure_is_reported_without_a_ready_or_completed_event(self):
        def fail():
            raise RuntimeError("private model initialization detail")

        self.assertEqual(self.execute(fail), 1)
        self.assertEqual(self.results.read_text(), "")
        self.assertEqual([row["stage"] for row in self.records(self.progress)],
                         ["models-loading"])
        self.assertNotIn("private model initialization detail", self.stderr.getvalue())

    def test_invalid_manifests_fail_before_creating_output(self):
        invalid = [None, {}, [], [{"frame": True, "path": "x"}],
                   [{"frame": -1, "path": "x"}], [{"frame": 0, "path": ""}],
                   [{"frame": 0, "path": "/does-not-exist"}],
                   [self.frames[0], self.frames[0]], self.frames[::-1]]
        for value in invalid:
            with self.subTest(value=value):
                self.manifest.write_text(json.dumps(value), encoding="utf8")
                self.assertEqual(self.execute(lambda: self.fail("engine started")), 1)
                self.assertFalse(self.results.exists())
                self.assertFalse(self.progress.exists())

    def test_existing_output_is_never_overwritten(self):
        for existing in [self.results, self.progress]:
            with self.subTest(existing=existing.name):
                existing.write_text("previous run\n", encoding="utf8")
                self.assertEqual(self.execute(lambda: self.fail("engine started")), 1)
                self.assertEqual(existing.read_text(), "previous run\n")
                for path in [self.results, self.progress]:
                    if path.exists():
                        path.unlink()

    def test_output_parent_must_be_private(self):
        public = self.directory / "public"
        public.mkdir(mode=0o755)
        os.chmod(public, 0o755)
        self.results = public / "results.jsonl"
        self.assertEqual(self.execute(lambda: self.fail("engine started")), 1)
        self.assertFalse(self.results.exists())
        self.assertEqual(stat.S_IMODE(public.stat().st_mode), 0o755)


if __name__ == "__main__":
    unittest.main()
