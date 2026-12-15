"""The straighten skill's script (python/skills/straighten/scripts/straighten.py), which the assistant runs in its
sandbox to measure and level a photo of writing: on drawn pages whose tilt is known, so every number can be checked."""
from __future__ import annotations

import importlib.util
import json
import math
import random
import runpy
import sys
from pathlib import Path

import pytest
from PIL import Image, ImageDraw

SCRIPT = Path(__file__).resolve().parents[2] / "python" / "skills" / "straighten" / "scripts" / "straighten.py"
spec = importlib.util.spec_from_file_location("straighten", SCRIPT)
st = importlib.util.module_from_spec(spec)
spec.loader.exec_module(st)
PAPER = (245, 245, 240)


def page(size: tuple[int, int] = (640, 480)) -> Image.Image:
    """A ruled page with lines of "writing" (short dark strokes) sitting on its rules."""
    rng = random.Random(1)
    img = Image.new("RGB", size, PAPER)
    draw = ImageDraw.Draw(img)
    for y in range(40, size[1] - 20, 24):
        draw.line([(30, y), (size[0] - 30, y)], fill=(160, 160, 190), width=2)
        x = 40
        while x < size[0] - 120:
            width = rng.randint(12, 40)
            draw.rectangle([x, y - 13, x + width, y - 3], fill=(40, 40, 60))
            x += width + rng.randint(6, 18)
    return img


def tilted(img: Image.Image, angle: float) -> Image.Image:
    """`img` turned so its lines rise to the right by `angle` degrees."""
    return img.rotate(angle, expand=True, fillcolor=PAPER, resample=Image.Resampling.BICUBIC)


def run(capsys: pytest.CaptureFixture[str], *argv: str) -> tuple[int, dict]:
    code = st.main(list(argv))
    return code, json.loads(capsys.readouterr().out)


@pytest.mark.parametrize("angle", [3.0, -2.0, 0.7, 9.0])
def test_a_known_tilt_is_measured_to_a_twentieth_of_a_degree(angle: float) -> None:
    found = st.measure_grey(st.grey(tilted(page(), angle)))
    assert found["tilt"] == pytest.approx(angle, abs=0.1) and found["clarity"] >= st.CLEAR


def test_fix_levels_trims_the_corners_drops_the_exif_tag_and_measures_the_result(
        tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    photo, out, check = tmp_path / "p.jpg", tmp_path / "out" / "p.jpg", tmp_path / "check.png"
    exif = Image.Exif()
    exif[st.EXIF_ORIENTATION] = 6  # stored on its side: viewers turn it a quarter clockwise
    tilted(page(), 3.0).rotate(90, expand=True).save(photo, exif=exif)
    code, report = run(capsys, "fix", str(photo), str(out), "--check", str(check))
    assert code == 0 and report["exif_orientation"] == 6
    assert report["levelled_by"] == pytest.approx(3.0, abs=0.1) and abs(report["after"]["tilt"]) <= 0.1
    with Image.open(out) as fixed:
        assert st.EXIF_ORIENTATION not in fixed.getexif() and fixed.width < report["size"][0]  # corners trimmed
    assert check.is_file()


def test_keep_corners_keeps_the_whole_picture(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    photo = tmp_path / "p.png"
    tilted(page(), 3.0).save(photo)
    _, kept = run(capsys, "fix", str(photo), str(tmp_path / "k.png"), "--keep-corners")
    assert kept["out_size"][0] > kept["size"][0]  # grown to hold the turned picture, corners filled


def test_a_quarter_turn_is_applied_clockwise_before_levelling(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    photo = tmp_path / "side.png"
    tilted(page(), -2.0).rotate(90, expand=True).save(photo)  # writing runs up the picture
    _, report = run(capsys, "fix", str(photo), str(tmp_path / "o.png"), "--turn", "270")
    assert report["turned"] == 270 and report["levelled_by"] == pytest.approx(-2.0, abs=0.1)
    assert report["out_size"][0] > report["out_size"][1]  # landscape again


def test_measure_changes_nothing_and_says_when_it_is_level(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    photo = tmp_path / "level.png"
    page().save(photo)
    code, report = run(capsys, "measure", str(photo))
    assert code == 0 and report["tilt"] == pytest.approx(0, abs=0.06)
    assert any("level already" in a for a in report["advice"])


def test_pages_tilted_differently_are_reported_with_what_to_do() -> None:
    left, right = tilted(page((320, 480)), 2.5), tilted(page((320, 480)), -1.0)
    spread = Image.new("RGB", (left.width + right.width, max(left.height, right.height)), PAPER)
    spread.paste(left, (0, 0))
    spread.paste(right, (left.width, 0))
    found = st.measure_grey(st.grey(spread))
    assert found["halves"]["left"]["tilt"] > 1.5 and found["halves"]["right"]["tilt"] < 0
    [note] = [a for a in st.advice(found) if "tilted differently" in a]
    assert "--angle" in note and "say which" in note


def test_a_wrong_angle_is_caught_by_measuring_the_result(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    photo = tmp_path / "t.png"
    tilted(page(), 3.0).save(photo)
    _, report = run(capsys, "fix", str(photo), str(tmp_path / "o.png"), "--angle", "0")
    assert report["advice"][0].startswith("Still tilted +3.0")


def test_a_file_that_is_not_a_picture_is_an_error(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    bad = tmp_path / "bad.jpg"
    bad.write_bytes(b"not a picture")
    code, report = run(capsys, "measure", str(bad))
    assert code == 1 and "could not be read as a picture" in report["error"]


def fits(w: float, h: float, inner_w: float, inner_h: float, angle: float) -> bool:
    """Whether an upright inner_w × inner_h box, centred, lies inside a w × h picture turned by `angle`."""
    a = math.radians(angle)
    for x, y in ((inner_w / 2, inner_h / 2), (inner_w / 2, -inner_h / 2)):
        # The box's corner, turned back into the picture's own frame, must be inside the picture.
        if abs(x * math.cos(a) + y * math.sin(a)) > w / 2 + 1e-6 or abs(-x * math.sin(a) + y * math.cos(a)) > h / 2 + 1e-6:
            return False
    return True


@pytest.mark.parametrize("w, h, angle", [(400, 300, 3.0), (300, 400, -3.0), (1000, 20, 30.0), (500, 500, 45.0)])
def test_the_trim_is_the_largest_rectangle_with_no_blank_corners(w: int, h: int, angle: float) -> None:
    inner_w, inner_h = st.largest_inside(w, h, angle)
    assert fits(w, h, inner_w, inner_h, angle) and fits(w, h, inner_w, inner_h, -angle)
    assert not fits(w, h, inner_w * 1.02 + 1, inner_h * 1.02 + 1, angle)  # nothing much larger fits


def test_no_trim_without_a_turn() -> None:
    assert st.largest_inside(400, 300, 0.0) == (400, 300)


def test_a_tiny_tilt_is_left_alone() -> None:
    img = page()
    assert st.straighten(img, 0.001, keep_corners=False) is img


def test_it_runs_as_a_script(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    photo = tmp_path / "p.png"
    page().save(photo)
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "measure", str(photo)])
    with pytest.raises(SystemExit) as done:
        runpy.run_path(str(SCRIPT), run_name="__main__")
    assert done.value.code == 0 and "tilt" in json.loads(capsys.readouterr().out)


def test_a_faint_or_blank_picture_is_not_turned_by_a_guess(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    photo = tmp_path / "blank.png"
    Image.new("RGB", (400, 300), PAPER).save(photo)
    _, report = run(capsys, "fix", str(photo), str(tmp_path / "o.png"))
    assert report["levelled_by"] == 0.0 and report["out_size"] == [400, 300]
    assert report["after"] == report["before"]  # unchanged, so not measured again
    assert report["advice"][0].startswith("Not levelled: the lines are too faint")
    assert any("hard to make out" in a for a in report["advice"])


@pytest.mark.parametrize("argv, message", [
    (["--angle", "90"], "is more than a tilt: use --turn"),
    (["--check", "check"], "fix failed:"),  # no extension: Pillow cannot tell what to write
    (["--angle", "nan"], "is more than a tilt"),
])
def test_bad_options_are_one_json_error(tmp_path: Path, capsys: pytest.CaptureFixture[str], argv: list[str],
                                        message: str) -> None:
    photo = tmp_path / "p.png"
    page().save(photo)
    code, report = run(capsys, "fix", str(photo), str(tmp_path / "o.png"), *argv)
    assert code == 1 and message in report["error"]


def test_transparent_parts_are_paper_not_ink(tmp_path: Path) -> None:
    photo = tmp_path / "t.png"
    scan = Image.new("RGBA", (320, 240), (0, 0, 0, 0))  # transparent black: as RGB it would all be ink
    draw = ImageDraw.Draw(scan)
    for y in range(30, 220, 20):
        draw.line([(20, y), (300, y)], fill=(30, 30, 30, 255), width=2)
    tilted_scan = scan.rotate(2.0, expand=True, resample=Image.Resampling.BICUBIC)
    tilted_scan.save(photo)
    img, _ = st.load(photo)
    assert img.getpixel((0, 0)) == (255, 255, 255)
    assert st.measure_grey(st.grey(img))["tilt"] == pytest.approx(2.0, abs=0.1)


def test_a_picture_too_large_to_open_is_one_json_error(tmp_path: Path, capsys: pytest.CaptureFixture[str],
                                                       monkeypatch: pytest.MonkeyPatch) -> None:
    photo = tmp_path / "p.png"
    page().save(photo)
    monkeypatch.setattr(st, "MAX_PIXELS", 100)
    code, report = run(capsys, "measure", str(photo))
    assert code == 1 and "more than 100 pixels" in report["error"]
    monkeypatch.setattr(st, "MAX_PIXELS", 10**9)
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 100)  # Pillow's own decompression-bomb check, raised on opening
    code, report = run(capsys, "measure", str(photo))
    assert code == 1 and "could not be read as a picture" in report["error"]
