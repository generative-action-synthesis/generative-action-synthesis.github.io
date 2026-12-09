#!/usr/bin/env python3
"""Build the Method animation GIF (media/gas-fig2.gif) from its MP4.

The source video's background is off-white (253, 253, 253) and the page is pure white, so neutral
near-white pixels (every channel >= 250, channels within 3 of each other) are set to exactly white
before quantising. The GIF background then matches the page, and the ditherer has no off-white
area to speckle. Resolution and frame rate are kept (the full-quality GIF chosen for the site).

usage: python3 tools/build-method-gif.py [SOURCE.mp4] [OUT.gif]      (needs ffmpeg, ffprobe, numpy)
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "media/gas-fig2.mp4"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "media/gas-fig2.gif"
NEAR_WHITE, NEUTRAL = 250, 3

info = json.loads(subprocess.run(
    ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "json", str(SOURCE)],
    capture_output=True, check=True, text=True).stdout)["streams"][0]
width, height, rate = info["width"], info["height"], info["r_frame_rate"]
raw_input = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}", "-r", rate, "-i", "-"]


def pipe_cleaned_frames(consumer):
    """Decode SOURCE, whiten its background frame by frame, and stream the frames into CONSUMER's stdin."""
    decoder = subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(SOURCE), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    frame_bytes = width * height * 3
    while chunk := decoder.stdout.read(frame_bytes):
        frame = np.frombuffer(chunk, np.uint8).reshape(height, width, 3).copy()
        low, high = frame.min(axis=2), frame.max(axis=2)
        frame[(low >= NEAR_WHITE) & (high - low <= NEUTRAL)] = 255
        consumer.stdin.write(frame.tobytes())
    consumer.stdin.close()
    if decoder.wait() or consumer.wait():
        sys.exit("ffmpeg failed")


with tempfile.TemporaryDirectory() as tmp:
    palette = Path(tmp) / "palette.png"
    pipe_cleaned_frames(subprocess.Popen(
        ["ffmpeg", "-v", "error", "-y", *raw_input, "-vf", "palettegen=max_colors=256:stats_mode=full", str(palette)], stdin=subprocess.PIPE))
    pipe_cleaned_frames(subprocess.Popen(
        ["ffmpeg", "-v", "error", "-y", *raw_input, "-i", str(palette), "-lavfi", "[0:v][1:v]paletteuse=dither=sierra2_4a", "-loop", "0", str(OUT)],
        stdin=subprocess.PIPE))
print(f"{OUT.relative_to(ROOT) if OUT.is_relative_to(ROOT) else OUT}: {width}x{height} at {rate} fps, {OUT.stat().st_size / 1e6:.2f} MB")
