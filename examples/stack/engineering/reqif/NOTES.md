# reqif

`reqif` is a Python library to read, change and write ReqIF files, the OMG exchange format for requirements that DOORS,
Polarion and Jama use (MIT licence, by Stanislav Pankevich, who also makes StrictDoc). This example uses 0.1.1.

## How it does this task

- The example writes a ReqIF 1.2 file by hand: one spec object type with `Text` and `Status` attributes, seven coffee
  machine requirements, and four spec relations (child to parent).
- It reads the file with `ReqIFParser`, resolves each attribute's long name through the type, then writes the bundle
  out with `ReqIFUnparser`, reads that again, and checks both give the same summary (the round trip).
- Tools count requirements by Status and list those with an id prefix and no parent. The check wants 4 Draft and
  `SW-003`. The Draft count is also made from the source list.

## Limits and notes

- A 0.1 version number: the API is thin and changes between releases. Values are keyed by attribute definition id, so
  you must map them to names yourself.
- The library does no business logic and little validation of what the tool that wrote the file meant.
- Claude wrote "Four" in words at first, so the task asks for the count as a digit.

Ran on 2026-12-08: PASS, 7 requirements and 4 links parsed, 4 Draft, round trip equal, SW-003 found (about 3 s).
