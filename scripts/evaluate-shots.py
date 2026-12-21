"""Compare Slate and an optional TransNetV2 ONNX export. Requires NumPy, OpenCV, Node 24."""
import argparse
import json
import subprocess
from pathlib import Path

import cv2
import numpy as np


def synthetic(seed=42):
    rng = np.random.default_rng(seed)
    cuts = [22, 28, 37, 49, 71, 90, 116, 142, 149, 164]
    if seed != 42:
        cuts = [16, 21, 44, 48, 71, 90, 116, 142, 156, 175]
    shots = []
    for i in range(len(cuts) + 1):
        img = cv2.resize(rng.integers(0, 256, (6, 9, 3), dtype=np.uint8), (160, 96))
        cv2.circle(img, (55, 48), 24, (255, 255, 255), -1)
        if seed != 42:
            # Two jump cuts retain the background while a foreground object changes.
            if i in (2, 4):
                img = shots[-1].copy()
                cv2.rectangle(img, (12, 15), (77, 75), (120, 85, 50), -1)
        shots.append(img)
    frames = []
    for n in range(190):
        i = np.searchsorted(cuts, n, side="right")
        img = np.roll(shots[i], n + (n - 90) * 8 if 90 <= n < 116 else n, axis=1)
        if n == 61:
            img = np.full_like(img, 255)
        if 137 <= n < 147:
            mix = (n - 137) / 10
            img = np.roll(cv2.addWeighted(shots[8], mix, shots[7], 1 - mix, 0), n, axis=1)
        frames.append(img)
    return frames, cuts


def read_video(path):
    cap = cv2.VideoCapture(str(path))
    frames = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        frames.append(cv2.resize(frame, (160, 96)))
    cap.release()
    if not frames:
        raise ValueError("Cannot read video")
    return frames


def slate(frames):
    # Reproduce the native YUV grid on the decoded fixture, then call the production detector.
    samples = []
    prev = older = None
    for i, frame in enumerate(frames):
        yuv = cv2.cvtColor(frame, cv2.COLOR_BGR2YUV_I420).reshape(-1)
        y = yuv[:15360].reshape(96, 160)
        u, v = yuv[15360:].reshape(2, 48, 80)
        rows, cols = np.mgrid[:18, :32]
        r, c = (2 * rows + 1) * 96 // 36, (2 * cols + 1) * 160 // 64
        sig = np.stack([y[r, c], y[r, c], u[r // 2, c // 2], v[r // 2, c // 2]]).astype(float)
        samples.extend([i * 33, 0 if prev is None else abs(sig - prev).mean(),
                        0 if older is None else abs(sig - older).mean()])
        older, prev = prev, sig
    js = """import {detectShots} from './src/domain/shotAnalysis.ts';
import fs from 'node:fs';
const samples = JSON.parse(fs.readFileSync(0, 'utf8'));
console.log(JSON.stringify(detectShots(samples, samples.length * 11).cuts.map(t => t / 33)));"""
    output = subprocess.check_output(["node", "--input-type=module", "-e", js],
                                     input=json.dumps(samples), text=True, cwd=Path(__file__).resolve().parents[1])
    return json.loads(output)


def transnet(frames, model):
    import onnxruntime as ort
    engine = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    rgb = np.array([cv2.resize(f, (48, 27))[:, :, ::-1] for f in frames], dtype=np.float32)
    padded = np.pad(rgb, ((25, 75), (0, 0), (0, 0), (0, 0)), mode="edge")
    scores = []
    for start in range(0, len(rgb), 50):
        batch = padded[None, start:start + 100]
        result = engine.run(None, {engine.get_inputs()[0].name: batch})[0]
        scores.extend(result.reshape(-1)[25:75])
    cuts = []
    for i, score in enumerate(scores[:len(rgb) - 1]):
        if score >= 0.5 and scores[i + 1] < 0.5:
            cuts.append(i + 1)
    return cuts


def report(name, predicted, expected):
    remaining = set(expected)
    errors = []
    for cut in predicted:
        if not remaining:
            break
        nearest = min(remaining, key=lambda x: abs(x - cut))
        if abs(nearest - cut) <= 1:
            errors.append(abs(nearest - cut))
            remaining.remove(nearest)
    hits = len(errors)
    print(name, predicted, "hits", hits, "false", len(predicted) - hits, "miss", sorted(remaining),
          "F1", round(2 * hits / max(1, len(expected) + len(predicted)), 3),
          "exact", errors.count(0))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", help="TransNet V2 ONNX, RGB float32 input, sigmoid outputs")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--video", help="Local short video")
    parser.add_argument("--cuts", help="Comma-separated first-frame indices, zero based")
    args = parser.parse_args()
    if args.video and not args.cuts:
        parser.error("--video requires --cuts")
    images, labels = (read_video(args.video), list(map(int, args.cuts.split(",")))) if args.video else synthetic(args.seed)
    print("Expected", labels)
    report("Slate", slate(images), labels)
    if args.model:
        report("TransNetV2", transnet(images, args.model), labels)
