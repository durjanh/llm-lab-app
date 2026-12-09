# ezdxf

ezdxf reads and writes DXF, the drawing exchange format AutoCAD and most 2D CAD tools open. It is pure Python (MIT
licence), so it installs with pip on any machine and needs no CAD program. This example uses ezdxf 1.4.5.

## How it does this task

- `draw_plate` makes a new R2018 drawing with two layers, `OUTLINE` (a closed `LWPOLYLINE`) and `HOLES` (four
  `CIRCLE`s), and saves it to a temp folder.
- It then opens the saved file with `ezdxf.readfile` and measures it with entity queries
  (`LWPOLYLINE[layer=='OUTLINE']`, `CIRCLE[layer=='HOLES']`): the outline's width and height from its vertices, each
  hole's radius, and the net area. So the check is on the file, not on what the code meant to write.
- Claude gets `draw_plate` as a tool and the task in words: 120 × 80 mm, four 8 mm holes 10 mm in. The run passes when
  the file holds that plate and Claude's answer gives the net area, 9600 − 4π·4² = 9398.94 mm².

## Limits and notes

- DXF stores geometry, not intent: there are no constraints or parameters in the file. Changing the plate means
  drawing it again, which is why the tool takes the sizes as inputs.
- ezdxf can also render to SVG or PDF through its `drawing` add-on (needs matplotlib or PyMuPDF); not used here.
- The DXF lands in the system temp folder (`stack-engineering-ezdxf-<random>/plate.dxf`); open it in any DXF viewer to look.

Ran on 2026-12-08: PASS, the agent drew 120 × 80 mm with four 8 mm holes, net 9398.94 mm² (about 5 s).
