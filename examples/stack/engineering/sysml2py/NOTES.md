# sysml2py

sysml2py builds and reads SysML v2 textual models from Python (MIT licence, by Westfall-io). SysML v2 is the new OMG
systems modelling language, with a text form. This example uses 1.2.0.

## How it does this task

- Builders (`PackageBuilder`, `Part`, `Attribute`) make a `DroneModel` package: a `Drone` part with seven parts, each
  with a `mass` attribute (the battery in kg, the rest in g). `dump()` writes SysML text, saved to a `.sysml` file.
- `read_model` parses the file into a lossless tree. The tools walk it for parts with a `mass` attribute and add the
  masses in grams. The hand sum is 450 + 210 + 4 x 60 + 25 = 925 g.

## Limits and notes

- Be honest about it: sysml2py parses structure, but does not evaluate expressions or units. The mass and unit come
  from a regular expression on each attribute's text, and the kg to g step is our own.
- The builder API is generated code (the package says so), with a large surface and thin documentation. The 1.x
  releases are a different design from the older 0.x ones.
- There is no model checking, no constraint solving and no standard library loading beyond writing `import SI::g`.
- `read_model` keeps a model faithfully but normalises whitespace.

Ran on 2026-12-08: PASS, 7 parts read back, total 925 g (about 3 s).
