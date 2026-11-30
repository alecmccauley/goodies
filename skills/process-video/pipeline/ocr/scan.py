"""Persist PP-OCRv4 detections per frame and emit text-free scan progress."""
import argparse
import fcntl
import json
import os
import stat
import sys
import time
from contextlib import redirect_stdout
from pathlib import Path


def create_engine():
    # Keep model imports inside the scan so persistence tests need no Paddle.
    from paddle.inference import Config
    from paddleocr import PaddleOCR
    from paddleocr.paddleocr import MODEL_URLS, maybe_download

    cache = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "video-pipeline"
    cache.mkdir(parents=True, exist_ok=True)
    detector = str(cache / "pp-ocrv4-mobile-det")
    with (cache / "models.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        # PaddleOCR 2.x otherwise selects a v3 detector with lang="en".
        maybe_download(detector, MODEL_URLS["OCR"]["PP-OCRv4"]["det"]["ch"]["url"])
        engine = PaddleOCR(
            lang="en", ocr_version="PP-OCRv4", use_gpu=False, cpu_threads=4,
            show_log=False, drop_score=0.3, use_angle_cls=False,
            # The Linux arm64 Paddle wheel omits the oneDNN configuration API.
            enable_mkldnn=hasattr(Config, "set_mkldnn_cache_capacity"),
            det_model_dir=detector, rec_model_dir=str(cache / "pp-ocrv4-en-rec"),
            cls_model_dir=str(cache / "angle-classifier"),
        )
    return engine


def scan(frames, engine):
    for frame in frames:
        detections = engine.ocr(frame["path"], cls=False)[0] or []
        rows = []
        for points, (text, score) in detections:
            if not text.strip():
                continue
            x, y = zip(*points)
            rows.append({"text": text, "score": float(score),
                         "box": [min(x), min(y), max(x), max(y)]})
        yield {"frame": frame["frame"], "rows": rows}


def load_manifest(path):
    with Path(path).open(encoding="utf8") as manifest:
        frames = json.load(manifest)
    if not isinstance(frames, list) or not frames:
        raise ValueError("Expected a nonempty frame manifest")
    previous = -1
    for frame in frames:
        if (not isinstance(frame, dict)
                or type(frame.get("frame")) is not int
                or frame["frame"] <= previous
                or not isinstance(frame.get("path"), str)
                or not frame["path"]
                or not Path(frame["path"]).is_file()):
            raise ValueError("Invalid frame manifest")
        previous = frame["frame"]
    return frames


def check_output(path):
    """Require caller-owned private directories; never chmod arbitrary paths."""
    if not path.parent.is_dir() or stat.S_IMODE(path.parent.stat().st_mode) != 0o700:
        raise ValueError("OCR output directory must have mode 0700")
    if path.exists() or path.is_symlink():
        raise FileExistsError("OCR output already exists")


def private_output(path):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    return os.fdopen(descriptor, "w", encoding="utf8")


def persist(handle, value):
    # Serialize first so invalid numbers never leave a partially written record.
    handle.write(json.dumps(value, allow_nan=False) + "\n")
    handle.flush()
    os.fsync(handle.fileno())


def run_scan(manifest, results, progress, engine_factory=create_engine, stdout=None):
    frames = load_manifest(manifest)
    results, progress = Path(results), Path(progress)
    if results.resolve() == progress.resolve():
        raise ValueError("Results and progress need different paths")
    for path in (results, progress):
        check_output(path)
    stdout = sys.stdout if stdout is None else stdout
    started = time.monotonic()
    with private_output(results) as detections, private_output(progress) as updates:
        def report(stage, completed=0, frame=None):
            event = {"stage": stage, "completed": completed, "total": len(frames),
                     "elapsedSeconds": time.monotonic() - started}
            if frame is not None:
                event.update(frame=frame, videoSeconds=frame / 30)
            persist(updates, event)
            stdout.write(json.dumps(event, allow_nan=False) + "\n")
            stdout.flush()

        report("models-loading")
        # Paddle and model downloads may print; stdout is reserved for progress.
        with redirect_stdout(sys.stderr):
            engine = engine_factory()
            report("models-ready")
            for completed, record in enumerate(scan(frames, engine), 1):
                persist(detections, record)
                report("ocr", completed, record["frame"])


def main(argv=None, engine_factory=create_engine, stdout=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest")
    parser.add_argument("--results", required=True)
    parser.add_argument("--progress", required=True)
    args = parser.parse_args(argv)
    try:
        run_scan(args.manifest, args.results, args.progress, engine_factory, stdout)
    except Exception as error:
        # Third-party errors can include recognized text. Keep them out of logs.
        print(f"OCR scan failed ({type(error).__name__}); completed records retained",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
