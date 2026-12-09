# cantools

cantools reads CAN database files (DBC, KCD, ARXML, SYM and more) and encodes and decodes frames with them. It is
pure Python and MIT licensed, an open-source project by Erik Moqvist and contributors. This example uses cantools 45.3.1.

## How it does this task

- The four engineering examples share one story: an `EngineData` message (id 0x100) with `EngineSpeed` (16 bits,
  0.25 rpm per bit) and `CoolantTemp` (8 bits, offset -40). cantools decodes it, python-can carries it and asammdf
  records it. Each folder holds its own copy of what it needs.
- The DBC is a short string in `run.py`, loaded with `cantools.database.load_string`. The tool `decode_frame` takes a
  frame id and hex bytes and returns the physical values.
- The library check encodes 3000 rpm and 20 degC and wants the bytes `e0 2e 3c`, worked out by hand (12000 = 0x2EE0
  little endian; 60 = 0x3C), then decodes them back.
- The task gives Claude the bytes `40 1F 87 ...`. The right answer is 2000 rpm and 95 degC, read from the tool's output.

## Limits and notes

- Signals come back as plain floats here; cantools can also return named choices (enums) and `NamedSignalValue`
  objects, which the tool would need to turn into strings.
- cantools installs python-can as a dependency, and also has a command line (`cantools decode`, `plot`, `monitor`).
- `decode_message` raises if the data is shorter than the message; the tool passes that error to Claude.

Ran on 2026-12-08: PASS, decoded `40 1F 87 00 00 00 00 00` as 2000 rpm and 95 degC (about 4 s).
