"""The coding agent's and the assistant's pictures (19_coding_agent.image_result): decoded, upright as a viewer shows
them, within Claude's size, never a damaged file sent on; and a picture counted as a picture in the token estimate."""
from __future__ import annotations

import base64
import io
import os
import struct
import sys

import pytest
from PIL import Image

from backend.app.services import spend
from backend.app.shared import coding_script as C


def picture(size: tuple[int, int], orientation: int | None = None, fmt: str = "JPEG", mode: str = "RGB") -> bytes:
    buf = io.BytesIO()
    exif = Image.Exif()
    if orientation is not None:
        exif[0x0112] = orientation
    Image.new(mode, size).save(buf, fmt, exif=exif)
    return buf.getvalue()


def shown(data: bytes, name: str, kind: str) -> tuple[str, Image.Image, str]:
    caption, image = C.image_result(name, data, kind)
    return caption["text"], Image.open(io.BytesIO(base64.b64decode(image["source"]["data"]))), image["source"]["media_type"]


def test_an_image_is_sent_as_what_it_is_not_what_its_name_says() -> None:
    _, img, kind = shown(picture((30, 20)), "work/chart.png", "image/png")  # JPEG bytes with a .png name
    assert kind == "image/jpeg" and img.size == (30, 20)
    _, img, kind = shown(picture((40, 40), fmt="PNG", mode="RGBA"), "logo.jpg", "image/jpeg")  # transparent PNG
    assert kind == "image/png" and img.mode == "RGBA" and img.getpixel((0, 0))[3] == 0  # still transparent


@pytest.mark.parametrize("data", [
    picture((300, 300))[:400],  # cut off part-way
    bytes(picture((20, 20), fmt="PNG")[:40]) + struct.pack(">I", 0xFFFFFFFF) + picture((20, 20), fmt="PNG")[44:],
], ids=["cut-off", "broken-chunk"])
def test_a_damaged_file_is_a_tool_error_never_sent_on(data: bytes) -> None:
    with pytest.raises(C.ToolError, match="not an image Pillow can read"):
        C.image_result("bad.png", data, "image/png")


@pytest.mark.parametrize("orientation, size, noted", [(6, (20, 40), True), (8, (20, 40), True), (3, (40, 20), True),
                                                      (1, (40, 20), False), (9, (40, 20), False), (0, (40, 20), False)])
def test_only_real_orientation_values_turn_a_photo(orientation: int, size: tuple[int, int], noted: bool) -> None:
    caption, img, _ = shown(picture((40, 20), orientation=orientation), "p.jpg", "image/jpeg")
    assert img.size == size and ("EXIF orientation" in caption) is noted


def test_a_phone_photo_with_a_second_picture_stays_a_jpeg() -> None:
    buf = io.BytesIO()
    first = Image.new("RGB", (2000, 1000))
    first.save(buf, "MPO", save_all=True, append_images=[first])
    _, img, kind = shown(buf.getvalue(), "phone.jpg", "image/jpeg")
    assert kind == "image/jpeg" and img.size == (1568, 784)


def test_a_large_file_is_shrunk_until_it_fits(monkeypatch: pytest.MonkeyPatch) -> None:
    buf = io.BytesIO()
    Image.frombytes("RGB", (300, 300), os.urandom(300 * 300 * 3)).save(buf, "PNG")  # noise: barely compresses
    monkeypatch.setattr(C, "MAX_IMAGE_BYTES", 200_000)
    caption, img, kind = shown(buf.getvalue(), "noise.png", "image/png")
    assert max(img.size) < 300 and kind == "image/png" and f"{img.width}×{img.height}" in caption
    monkeypatch.setattr(C, "MAX_IMAGE_BYTES", 1_000)  # cannot fit even at the smallest edge: says so
    with pytest.raises(C.ToolError, match="larger than 5 MB"):
        C.image_result("noise.png", buf.getvalue(), "image/png")


def test_too_many_pixels_are_refused_before_decoding(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(C, "MAX_IMAGE_PIXELS", 100)
    with pytest.raises(C.ToolError, match="too many pixels"):
        C.image_result("bomb.png", picture((20, 20), fmt="PNG"), "image/png")
    monkeypatch.setattr(C, "MAX_IMAGE_PIXELS", 10**9)
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 10)  # Pillow's own bomb check, raised while opening
    with pytest.raises(C.ToolError, match="not an image Pillow can read"):
        C.image_result("bomb.png", picture((20, 20), fmt="PNG"), "image/png")


def test_a_deep_image_keeps_its_range_rather_than_turning_white() -> None:
    deep = Image.new("I;16", (20, 10))
    deep.putdata([1000 if x < 10 else 3000 for _ in range(10) for x in range(20)])  # well under 16-bit white
    buf = io.BytesIO()
    deep.save(buf, "PNG")
    _, img, kind = shown(buf.getvalue(), "depth.png", "image/png")
    assert kind == "image/png" and img.getpixel((0, 0))[0] == 0 and img.getpixel((19, 0))[0] == 255


def test_a_mode_pillow_cannot_convert_is_a_tool_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(C, "_fitted", lambda img, photo: (_ for _ in ()).throw(ValueError("odd mode")))
    with pytest.raises(C.ToolError, match="could not be prepared to show: ValueError: odd mode"):
        C.image_result("odd.jpg", picture((40, 20), orientation=6), "image/jpeg")


def test_without_pillow_an_image_is_sent_as_it_is(monkeypatch: pytest.MonkeyPatch) -> None:
    data = picture((30, 20))
    monkeypatch.setitem(sys.modules, "PIL", None)  # importing it now fails
    caption, image = C.image_result("a.jpg", data, "image/jpeg")
    assert caption["text"] == "a.jpg" and base64.b64decode(image["source"]["data"]) == data


def test_a_picture_counts_as_a_picture_not_as_its_base64_text() -> None:
    big = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "A" * 1_000_000}}
    estimate = spend.estimate_tokens([{"role": "user", "content": [{"type": "text", "text": "hi"}, big]}])
    assert spend.IMAGE_TOKENS < estimate < spend.IMAGE_TOKENS + 100  # not 275,000
    url = {"type": "image", "source": {"type": "url", "url": "https://example.test/a.png"}}
    assert spend.estimate_tokens([url]) < 100  # only base64 pictures are swapped
    assert spend.without_images(({"a": [big, big]},)) == ([{"a": [{"type": "image"}, {"type": "image"}]}], 2)
