---
name: straighten
description: Measures and corrects the tilt of a photo or scan of writing (a diary, a form, a page, a receipt) with a bundled script, and reports how level the result is. Use whenever a task asks to turn, rotate, straighten, deskew or level a picture.
---

# Straighten a photo

Never guess a tilt by eye, and never judge a result by eye alone: measure it with the script.

## 1. Decide which way up it goes

Look at the picture with `read_file` (you see it as a viewer shows it, its EXIF turn applied). If the writing runs up
or down the page, or is upside down, note the quarter turn it needs, clockwise: 90, 180 or 270. The script cannot tell
which way up writing goes; you can.

## 2. Measure, then fix

```bash
python skills/straighten/scripts/straighten.py measure inputs/photo.jpg
python skills/straighten/scripts/straighten.py fix inputs/photo.jpg outputs/photo-straight.jpg --turn 90 --check work/check.jpg
```

Each prints one JSON object. Angles are degrees, positive when the lines rise to the right.

- `tilt`: the tilt of the middle of the picture. `fix` levels by it unless you pass `--angle` (at most 15°; a
  quarter or half turn is `--turn`).
- `halves`: the left and right halves, each with its own tilt and `clarity`. The two pages of an open book curve and
  are often tilted differently; then no one rotation levels both. If the writing that matters is on one half, fix
  with `--angle` set to that half's tilt, and tell the person which page you levelled.
- `clarity`: how clearly the lines stood out. When it is too low to trust, the advice says so, and `fix` does not
  level by the measured tilt at all: look at the picture and pass the tilt you see with `--angle`.
- `after`: the result measured again. `fix` trims the blank corners a rotation leaves (`--keep-corners` keeps the
  whole picture and fills them instead) and writes the file without its EXIF tag, so it looks the same everywhere.
- `advice`: what the numbers mean, in words. Follow it.

## 3. Check before you hand it over

Look at the `--check` image with `read_file`: it has level guide lines across it, so any tilt left shows against them.
Report the tilt you corrected, the tilt left after (from `after`), and anything the advice says you could not fix,
such as curved pages.
