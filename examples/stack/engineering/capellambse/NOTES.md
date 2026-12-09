# capellambse

capellambse is a Python library that reads and edits Capella models (Apache 2.0 with the OFL font licence, by the
DB InfraGO team). Capella is the open-source model-based systems engineering tool in the Eclipse Foundation, which
models a system in operational, system, logical and physical layers. This example uses 0.8.1.

## How it does this task

- It downloads Eclipse's In-Flight Entertainment System sample (Capella 6.1.0) once into a cache in the system temp
  folder, checks it against a pinned SHA-256, unpacks it, and loads it with `capellambse.MelodyModel`. Nothing from
  the model is committed.
- The library check compares capellambse's counts (23 logical components, 64 logical functions) with a count made
  another way: matching the element types in the raw `.capella` XML.
- Tools return the counts (4 of the components are actors) and the non-actor component with the most allocated
  functions: Seat TV Airline-Specific Interactions Manager, with 5.

## Limits and notes

- It needs the network once, to the RWTH Aachen mirror of Eclipse's samples. Without it the example SKIPs. The
  package's own known-model entry for a coffee machine points to a GitHub repository that no longer exists, so
  it is not used.
- Loading a 20 MB model takes a few seconds. Diagram rendering needs extra parts and is not used.
- capellambse is read and edit, not a modelling tool: it does not run Capella's validation rules.

Ran on 2026-12-08: PASS, 23 logical components and 64 functions (matching the raw XML), busiest component found (about 20 s).
