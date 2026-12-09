# pyxcp

pyxcp is a Python master for XCP (ASAM MCD-1), the protocol calibration tools use to read and write an ECU's memory
over CAN, Ethernet, USB or serial. It is open source (LGPL-3.0), written by Christoph Schueler. This example uses
pyxcp 0.31.0.

## How it does this task

- There is no ECU here, so `run.py` carries `TinyXcpSlave`, a minimal XCP-on-TCP slave (about 50 lines): CONNECT,
  GET_STATUS, GET_ID, SET_MTA, UPLOAD, SHORT_UPLOAD, DISCONNECT over a 8 KB byte array. It runs in a thread on
  `127.0.0.1:18960`. It is a stand-in to exercise the master, not an XCP implementation to rely on.
- The master side is pure pyxcp: `create_application_from_config` with the Eth transport, `Master("eth", app)`,
  `connect()`, `identifier(0)` (GET_ID then UPLOAD) and `shortUpload(n, address)`.
- Two signals live in the slave's memory, packed with `struct`: coolant_temp float32 at 0x1000 = 87.5 and
  engine_speed uint16 at 0x1004 = 3250. The task gives Claude that table as its "A2L file".
- For a real slave (an ECU, or Vector's XCPlite demo) set `XCP_HOST` and `XCP_PORT`, and `XCP_ADDRESS` and
  `XCP_DATATYPE` for a signal it holds. The stand-in is then not started, and the run passes when pyxcp connects,
  identifies the ECU and reads that signal. The agent step is left out, because its signal table is the stand-in's.

## Limits and notes

- pyxcp uses a global application object built from a config file or `create_application_from_config`; `Master` also
  needs the application passed in (`Master("eth", app)`). The examples in the package differ on this.
- The tool does not do seed and key unlock, DAQ lists, calibration writes or A2L parsing, all of which pyxcp supports.
- Real ECUs need correct address extensions and byte order; the stand-in is little endian with byte granularity only.

Ran on 2026-12-08: PASS, engine_speed 3250 rpm read from ECU 'STACK-LAB-ECU-1' (stand-in slave) at 0x1004 (about 5 s).
