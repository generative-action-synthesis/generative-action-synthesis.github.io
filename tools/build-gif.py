#!/usr/bin/env python3
"""Build a site GIF from an MP4, with its background set to the page's exact white.

The source videos have off-white backgrounds (253 panels, 242-244 frames) while the page is pure
white. Neutral light pixels (every channel >= --white-from, channels within --neutral of each other) are set
to exactly white before quantising, so the GIF background matches the page and the ditherer has no
off-white area to speckle. Pixels that go in pure white also come out pure white: dithering would
otherwise carry rounding error from camera footage into the white around it. --keep protects
rectangles (e.g. camera footage) from whitening, and with --content everything outside the given
rectangles is treated as the video's frame and made white. Resolution and frame rate are kept.
--still also writes a whitened JPEG of one frame, used as the image for visitors who prefer
reduced motion.

An OUT ending in .mp4 writes the same whitened frames as H.264 instead of a GIF, tagged BT.709 so
browsers decode its white as the page's white.

usage (needs ffmpeg, ffprobe, numpy, pillow):
  python3 tools/build-gif.py media/gas-fig2.mp4 media/gas-fig2.gif
  python3 tools/build-gif.py media/teleop-glove.mp4 media/teleop-glove.gif --white-from 240 --neutral 5 \\
      --content 40,27,945,1035 --content 976,27,1881,1035 \\
      --keep 76,160,480,556 --keep 506,160,910,556 --keep 1220,160,1624,556 \\
      --still assets/teleop-glove.jpg --still-time 6.9
  # same frames as an MP4: use the teleop-glove.gif options with OUT media/teleop-glove-white.mp4
"""
import argparse
import json
import queue
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

import numpy as np
from PIL import Image

parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
parser.add_argument("source", type=Path)
parser.add_argument("out", type=Path)
parser.add_argument("--white-from", type=int, default=250, help="neutral pixels at or above this level become white (default 250)")
parser.add_argument("--neutral", type=int, default=3, help="largest channel spread still treated as neutral grey (default 3)")
parser.add_argument("--content", action="append", default=[], metavar="X0,Y0,X1,Y1", help="content rectangle; outside all of them becomes white (repeatable)")
parser.add_argument("--keep", action="append", default=[], metavar="X0,Y0,X1,Y1", help="rectangle left untouched (repeatable)")
parser.add_argument("--still", type=Path, help="also write a whitened JPEG of one frame here")
parser.add_argument("--still-time", type=float, default=0.0, help="time of the still frame, in seconds")
args = parser.parse_args()

info = json.loads(subprocess.run(
    ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "json", str(args.source)],
    capture_output=True, check=True, text=True).stdout)["streams"][0]
width, height, rate = info["width"], info["height"], info["r_frame_rate"]
raw_input = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}", "-r", rate, "-i", "-"]
frame_bytes = width * height * 3


def rectangles(boxes, inside):
    mask = np.full((height, width), not inside)
    for box in boxes:
        x0, y0, x1, y1 = map(int, box.split(","))
        mask[y0:y1, x0:x1] = inside
    return mask


protected = rectangles(args.keep, inside=True)
outer_frame = rectangles(args.content, inside=False) if args.content else np.zeros((height, width), bool)


def whiten(frame):
    low, high = frame.min(axis=2), frame.max(axis=2)
    frame[((low >= args.white_from) & (high - low <= args.neutral) & ~protected) | outer_frame] = 255
    return frame


def whitened_frames():
    """Decode the source and yield each frame with its background whitened."""
    decoder = subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(args.source), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    while chunk := decoder.stdout.read(frame_bytes):
        yield whiten(np.frombuffer(chunk, np.uint8).reshape(height, width, 3).copy())
    if decoder.wait():
        sys.exit("ffmpeg could not decode the source")


def ffmpeg(*command, **pipes):
    return subprocess.Popen(["ffmpeg", "-v", "error", "-y", *raw_input, *command], **pipes)


def finish(*processes):
    if any(process.wait() for process in processes):
        sys.exit("ffmpeg failed")


def build_mp4():
    """Encode the whitened frames as H.264, converted to and tagged as BT.709 limited range."""
    encoder = ffmpeg("-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv", "-c:v", "libx264", "-preset", "slow", "-crf", "18",
                     "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
                     "-movflags", "+faststart", "-an", str(args.out), stdin=subprocess.PIPE)
    for frame in whitened_frames():
        encoder.stdin.write(frame.tobytes())
    encoder.stdin.close()
    finish(encoder)


def build_gif():
    with tempfile.TemporaryDirectory() as tmp:
        palette = Path(tmp) / "palette.png"
        # 1. One palette for the whole animation.
        generator = ffmpeg("-vf", "palettegen=max_colors=256:stats_mode=full", str(palette), stdin=subprocess.PIPE)
        for frame in whitened_frames():
            generator.stdin.write(frame.tobytes())
        generator.stdin.close()
        finish(generator)
        colours = np.asarray(Image.open(palette).convert("RGB")).reshape(-1, 3)
        assert (colours == 255).all(axis=1).any(), "the palette has no pure white"

        # 2. Dither each frame to the palette, then 3. put back the pure white the dithering disturbed and
        # encode with the same palette (the frames already use only its colours, so no second dithering).
        ditherer = ffmpeg("-i", str(palette), "-lavfi", "[0:v][1:v]paletteuse=dither=sierra2_4a", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        encoder = ffmpeg("-i", str(palette), "-lavfi", "[0:v][1:v]paletteuse=dither=none", "-loop", "0", str(args.out), stdin=subprocess.PIPE)
        white_masks = queue.Queue()

        def feed_ditherer():
            for frame in whitened_frames():
                white_masks.put((frame == 255).all(axis=2))
                ditherer.stdin.write(frame.tobytes())
            ditherer.stdin.close()
            white_masks.put(None)

        feeder = threading.Thread(target=feed_ditherer)
        feeder.start()
        while (white := white_masks.get()) is not None:
            dithered = np.frombuffer(ditherer.stdout.read(frame_bytes), np.uint8).reshape(height, width, 3).copy()
            dithered[white] = 255
            encoder.stdin.write(dithered.tobytes())
        feeder.join()
        encoder.stdin.close()
        finish(ditherer, encoder)


if args.out.suffix.lower() == ".mp4":
    build_mp4()
else:
    build_gif()
print(f"{args.out}: {width}x{height} at {rate} fps, {args.out.stat().st_size / 1e6:.2f} MB")

if args.still:
    chunk = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(args.still_time), "-i", str(args.source), "-frames:v", "1",
                            "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    still = whiten(np.frombuffer(chunk, np.uint8).reshape(height, width, 3).copy())
    Image.fromarray(still).save(args.still, quality=92, subsampling=0)
    print(f"{args.still}: {width}x{height} still at {args.still_time} s, {args.still.stat().st_size / 1e3:.0f} kB")
