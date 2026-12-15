"""Measures how far a photo or scan of writing is tilted, and straightens it: numpy and Pillow only. Which way up the
picture goes (a quarter or half turn) is for whoever looks at it to decide: pass --turn. This levels what is left.

    python straighten.py measure PHOTO
    python straighten.py fix PHOTO OUT [--turn 90|180|270] [--angle DEGREES] [--keep-corners] [--check CHECK.jpg]

Both print one JSON object. Angles are in degrees, positive when the lines rise to the right. The picture is read as a
viewer shows it (its EXIF orientation applied), and `fix` writes it without the tag, so it looks the same everywhere.

How the tilt is found: on the ink alone (the dark marks), the rotation that makes the rows of ink most uneven, since
level lines of writing and ruled lines put all their ink in a few rows. A coarse search on a small copy finds it to
half a degree, then a fine one to a twentieth. Each half of the picture is measured too, because the two pages of an
open book curve towards the spine and are rarely tilted the same way; when they disagree, one rotation cannot level
both, and the output says so. Only the middle of the picture is measured: its edges hold the desk, the book's edges
and any blank corners left by an earlier rotation, whose straight borders would be read as lines.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

WORK_EDGE = 1600  # the fine search works at this size: enough for a twentieth of a degree
COARSE_EDGE = 800  # the coarse search works on a smaller copy
SEARCH = 15.0  # tilts further than this are not looked for: past it, the picture needs a quarter turn, not levelling
COARSE_STEP = 0.5  # degrees between the coarse search's tries
FINE_STEP = 0.05  # ... and the fine one's, within one coarse step either side
PAGES_DISAGREE = 0.6  # halves further apart than this are reported: the pages curve, so no one rotation levels both
BORDER = 0.08  # this share of each edge is left out of the measuring
INK_CONTRAST = 0.08  # a mark this much darker than what is around it counts as ink
CLEAR = 1.5  # the best rotation's unevenness over the median try's: under this, the lines are hard to make out
CHECK_EDGE = 1200  # the check image's size
MAX_PIXELS = 50_000_000  # larger pictures are refused before decoding: several copies of one are held at once
EXIF_ORIENTATION = 0x0112  # the EXIF tag that tells viewers how to turn or flip a photo


def load(path: str | Path) -> tuple[Image.Image, int]:
    """The picture as a viewer shows it, and the EXIF orientation it had (1 when none). Transparent parts become
    white paper, not black, which would read as ink."""
    with Image.open(path) as img:
        if img.width * img.height > MAX_PIXELS:
            raise ValueError(f"it is {img.width}×{img.height}, more than {MAX_PIXELS:,} pixels: make a smaller copy")
        orientation = img.getexif().get(EXIF_ORIENTATION, 1)
        shown = ImageOps.exif_transpose(img)
        if "A" not in shown.getbands() and "transparency" not in shown.info:
            return shown.convert("RGB"), orientation
        shown = shown.convert("RGBA")
    paper = Image.new("RGB", shown.size, (255, 255, 255))
    paper.paste(shown, mask=shown.getchannel("A"))
    return paper, orientation


def grey(img: Image.Image) -> Image.Image:
    """The picture in grey, no larger than WORK_EDGE."""
    small = img.convert("L")
    small.thumbnail((WORK_EDGE, WORK_EDGE))
    return small


def ink(picture: Image.Image) -> Image.Image:
    """The thin dark marks (writing, printed and ruled lines) of a grey picture, as white on black: each pixel is
    compared with a blurred copy of the picture around it, so a dark desk, a book's cover or a shadow is background,
    not ink. A rotation fills the corners with black, which counts as nothing."""
    radius = max(4, max(picture.size) // 100)
    around = np.asarray(picture.filter(ImageFilter.GaussianBlur(radius)), dtype=np.int16)
    return Image.fromarray(((np.asarray(picture, dtype=np.int16) < around - INK_CONTRAST * 255) * 255).astype(np.uint8))


def row_unevenness(mask: Image.Image, angle: float) -> float:
    """How unevenly the ink falls across rows once the picture is turned by -angle: highest when lines are level."""
    turned = np.asarray(mask.rotate(-angle, resample=Image.Resampling.BILINEAR, fillcolor=0), dtype=np.float32)
    return float(turned.sum(axis=1).var())


def best_rotation(mask: Image.Image, angles: np.ndarray) -> tuple[float, float]:
    """Of `angles`, the one that makes the rows of ink most uneven, and how far it stands out from the median try."""
    scores = np.array([row_unevenness(mask, a) for a in angles])
    return float(angles[int(np.argmax(scores))]), float(scores.max() / max(float(np.median(scores)), 1e-9))


def ink_tilt(picture: Image.Image) -> dict[str, float]:
    """The tilt of the lines in a grey picture, to FINE_STEP, and how clearly it stood out (see CLEAR)."""
    small = picture.copy()
    small.thumbnail((COARSE_EDGE, COARSE_EDGE))
    coarse, clarity = best_rotation(ink(small), np.arange(-SEARCH, SEARCH + COARSE_STEP / 2, COARSE_STEP))
    fine, _ = best_rotation(ink(picture),
                            np.arange(coarse - COARSE_STEP, coarse + COARSE_STEP + FINE_STEP / 2, FINE_STEP))
    return {"tilt": round(fine, 2), "clarity": round(clarity, 1)}


def measure_grey(picture: Image.Image) -> dict[str, Any]:
    """The tilt of the middle of a grey picture, and of each half of it, each with how clearly its lines stood out."""
    w, h = picture.size
    core = picture.crop((int(w * BORDER), int(h * BORDER), int(w * (1 - BORDER)), int(h * (1 - BORDER))))
    half = core.width // 2
    return {**ink_tilt(core), "halves": {"left": ink_tilt(core.crop((0, 0, half, core.height))),
                                         "right": ink_tilt(core.crop((half, 0, core.width, core.height)))}}


def advice(found: dict[str, Any]) -> list[str]:
    """What the numbers mean, in words the agent can act on."""
    notes = []
    left, right = found["halves"]["left"], found["halves"]["right"]
    if min(left["clarity"], right["clarity"]) >= CLEAR and abs(left["tilt"] - right["tilt"]) > PAGES_DISAGREE:
        notes.append(f"The two halves are tilted differently ({left['tilt']:+.2f}° and {right['tilt']:+.2f}°): the "
                     "pages curve, so one rotation cannot level both. The overall tilt is used. If the writing that "
                     "matters is on one half, level by that half's tilt with --angle; say which to the person.")
    if found["clarity"] < CLEAR:
        notes.append("The lines are hard to make out, so the tilt is less certain: check the result with --check.")
    if abs(found["tilt"]) < 0.2:
        notes.append("The tilt is under 0.2°: it is level already.")
    return notes


def largest_inside(w: int, h: int, angle: float) -> tuple[int, int]:
    """The largest upright rectangle that fits inside a w × h picture turned by `angle`: no blank corners. The usual
    two cases: a long, thin picture is limited by its short side alone (its corners touch the long edges); otherwise
    all four corners touch."""
    a = math.radians(abs(angle))
    if a == 0:
        return w, h
    long_side, short_side = max(w, h), min(w, h)
    sin, cos = math.sin(a), math.cos(a)
    if short_side <= 2 * sin * cos * long_side or abs(sin - cos) < 1e-10:
        half = 0.5 * short_side
        x, y = (half / sin, half / cos) if w >= h else (half / cos, half / sin)
    else:
        cos2 = cos * cos - sin * sin
        x, y = (w * cos - h * sin) / cos2, (h * cos - w * sin) / cos2
    return int(x), int(y)


def straighten(img: Image.Image, angle: float, keep_corners: bool) -> Image.Image:
    """The picture turned so lines tilted by `angle` are level, trimmed to leave no blank corners unless asked."""
    if abs(angle) < 0.01:
        return img
    edge = tuple(int(v) for v in np.median(np.asarray(img)[[0, -1]].reshape(-1, 3), axis=0))
    turned = img.rotate(-angle, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=edge)
    if keep_corners:
        return turned
    w, h = largest_inside(img.width, img.height, angle)
    left, top = (turned.width - w) // 2, (turned.height - h) // 2
    return turned.crop((left, top, left + w, top + h))


def check_image(img: Image.Image, path: str | Path) -> None:
    """A small copy with level guide lines across it, to look at: any tilt shows against the guides."""
    small = img.copy()
    small.thumbnail((CHECK_EDGE, CHECK_EDGE))
    draw = ImageDraw.Draw(small)
    for y in range(30, small.height, 40):
        draw.line([(0, y), (small.width, y)], fill=(0, 150, 255), width=1)
    small.save(path)


def save(img: Image.Image, out: Path) -> None:
    """Written without EXIF; a JPEG at high quality, anything else as its extension says."""
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.suffix.lower() in (".jpg", ".jpeg"):
        img.save(out, quality=92)
    else:
        img.save(out)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    measure_p = sub.add_parser("measure", help="report the tilt; change nothing")
    measure_p.add_argument("photo")
    f = sub.add_parser("fix", help="turn and level the picture, then measure the result")
    f.add_argument("photo")
    f.add_argument("out")
    f.add_argument("--turn", type=int, choices=[0, 90, 180, 270], default=0, help="a quarter turn first, clockwise")
    f.add_argument("--angle", type=float, help=f"level by this tilt (at most {SEARCH:g}°) instead of the measured one")
    f.add_argument("--keep-corners", action="store_true", help="keep the whole picture; fill the corners instead")
    f.add_argument("--check", help="also write a small copy with level guide lines, to look at (.jpg or .png)")
    args = parser.parse_args(argv)
    if args.command == "fix" and args.angle is not None and not abs(args.angle) <= SEARCH:  # NaN fails this too
        return fail(f"--angle {args.angle:g} is more than a tilt: use --turn 90, 180 or 270 for a quarter or half "
                    "turn, and --angle only to level what is left.")
    try:
        img, orientation = load(args.photo)
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        return fail(f"{args.photo} could not be read as a picture: {exc}")
    try:
        report = measure(img) if args.command == "measure" else fix(args, img)
    except (OSError, ValueError) as exc:  # a picture too small to measure, an output kind Pillow cannot write
        return fail(f"{args.command} failed: {exc}")
    print(json.dumps({"photo": args.photo, "exif_orientation": orientation, "size": list(img.size), **report}))
    return 0


def fail(message: str) -> int:
    """One JSON error line, as every other outcome is one JSON line."""
    print(json.dumps({"error": message}))
    return 1


def measure(img: Image.Image) -> dict[str, Any]:
    found = measure_grey(grey(img))
    return {**found, "advice": advice(found)}


def fix(args: argparse.Namespace, img: Image.Image) -> dict[str, Any]:
    """Turned and levelled, then measured again. A tilt measured on lines too faint to make out is not applied: a
    blank or faint picture would otherwise be turned by a guess."""
    if args.turn:
        img = img.rotate(-args.turn, expand=True)  # Pillow turns anticlockwise; --turn is clockwise
    before = measure_grey(grey(img))
    guessed = False
    if args.angle is not None:
        angle = args.angle
    elif before["clarity"] < CLEAR:
        angle, guessed = 0.0, True
    else:
        angle = before["tilt"]
    fixed = straighten(img, angle, args.keep_corners)
    after = before if fixed is img else measure_grey(grey(fixed))  # unchanged: no need to measure it again
    save(fixed, Path(args.out))
    if args.check:
        check_image(fixed, args.check)
    notes = advice(after)
    if guessed:
        notes.insert(0, f"Not levelled: the lines are too faint to measure (clarity {before['clarity']}). Look at the "
                        "picture; if it is tilted, pass the tilt you see with --angle.")
    elif abs(after["tilt"]) > 0.3:
        notes.insert(0, f"Still tilted {after['tilt']:+.2f}° after levelling: look at the check image; if it is right, "
                        "pass --angle to override.")
    return {"turned": args.turn, "levelled_by": angle, "before": before, "after": after, "out": args.out,
            "out_size": list(fixed.size), "advice": notes}


if __name__ == "__main__":
    sys.exit(main())
