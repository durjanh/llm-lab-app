# pythonocc

pythonocc-core is the Python binding to OpenCascade Technology (OCCT), the open-source CAD kernel under CadQuery and
build123d too (LGPL 3 licence). It is lower level than they are: you build shapes with `BRepPrimAPI_*` classes, join
them with `BRepAlgoAPI_*` booleans and measure with `GProp`. This example uses pythonocc-core 8.0.1.2 (OCCT 8.0.1).

## Install: conda only

pythonocc-core is not on PyPI. This folder's `.venv` is a micromamba environment, so `.venv/bin/python` works as for
the other tools and `run_all.py` needs no special case:

```
brew install micromamba
cd examples/stack/engineering/pythonocc
micromamba create -y -p ./.venv -c conda-forge python=3.12 pythonocc-core=8.0.1.2
./.venv/bin/python -m pip install anthropic==2.8.0
```

Give `-p` a path with a slash (`./.venv`). A bare `.venv` is read as an environment name and lands in
`~/.micromamba/envs/`. If micromamba or the package is missing, the run SKIPs and prints these steps.

## How it does this task

- `drill_block` makes a box, makes a cylinder, subtracts it with `BRepAlgoAPI_Cut`, checks the result with
  `BRepCheck_Analyzer`, and measures it with `brepgprop.VolumeProperties`: volume (`Mass()`) and centre of mass.
- The hole is off-centre, so the centre of mass shifts from the middle. The check takes moments by hand:
  V = 40·30·20 − π·5²·20 = 22 429.2 mm³, and x = (24 000·20 − 1570.8·10) / V = 20.7 mm.
- Claude is asked for the volume left and the centre of mass along the length.

## Limits and notes

- The API is C++ shaped: many small classes, and some methods changed name between versions (`brepgprop_VolumeProperties`
  became `brepgprop.VolumeProperties`). Code from older tutorials often fails.
- There is no `OCC.Core.VERSION` module in 8.0.1.2, so the version is read from conda (`micromamba list`).
- Not tested here: viewers (`OCC.Display`), which need a GUI toolkit.

Ran on 2026-12-08: PASS, the agent drilled the block, volume 22429.2 mm³, centre of mass x 20.7 mm.
