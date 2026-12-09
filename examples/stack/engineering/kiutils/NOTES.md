# kiutils

kiutils reads, edits and writes KiCad 6, 7 and 8 files (footprints, symbols, boards, schematics) as Python objects
with no KiCad install. It is pure Python (GPL-3.0 licence) and parses KiCad's S-expression text format. This example
uses kiutils 1.4.8.

## How it does this task

- `make_header` builds a single-row through-hole footprint with `Footprint.create_new` and one `Pad` per pin (round
  1.7 mm copper, 1.0 mm drill), saves it as `header.kicad_mod`, then loads the file with `Footprint.from_file`.
- It measures the loaded pads: the count, the gap between neighbours (and whether all gaps are equal), the span from
  first to last pad and the drill size. So the check is on the saved file, not on what the code meant to write.
- Claude gets the tool and the task in words: an 8-pin header at 2.54 mm. The run passes when the file holds 8 pads at
  that pitch and Claude's answer gives the pin 1 to pin 8 distance, 7 x 2.54 = 17.78 mm.

## Limits and notes

- kiutils targets the KiCad 6 to 8 file formats; newer KiCad releases may write fields it does not know yet.
- `create_new` only accepts the footprint type `smd`, `through_hole` or `other`; an empty string raises an error.
- It does no design-rule checks or rendering. It edits files; KiCad does the rest.
- The file lands in the system temp folder (`stack-engineering-kiutils-<random>/header.kicad_mod`); open it in KiCad to look.

Ran on 2026-12-08: PASS, the agent made an 8-pin 2.54 mm header, 8 pads, span 17.78 mm (about 3 s).
