# asammdf

asammdf reads, writes and edits MDF files (ASAM MDF, versions 2, 3 and 4), the measurement format used by CANape,
INCA and vehicle data loggers. It is LGPL-3.0 licensed, an open-source project by Daniel Hrisca. This example uses
asammdf 8.8.35 with numpy 2.5.5.

## How it does this task

- Same vehicle story as the other three tools: an `EngineSpeed` channel in rpm.
- `record()` builds a 10 s ramp (800 rpm plus 200 rpm per second, 100 Hz, 1001 samples) as an `asammdf.Signal`, and saves it
  as an MDF 4.10 file in the temp folder.
- The tool `signal_stats` reopens the saved file, reads the channel with `mdf.get`, and returns the maximum, the mean
  and the seconds above a threshold (samples above it times the sample step).
- The library check compares the saved-and-reloaded numbers with numpy on the source data (max 2800, mean 1800) and
  with the straight line: above 2005 rpm from t = 6.025 s, so about 3.975 s. The sample count gives 3.98 s.
- The task asks for the time above 2005 rpm and the maximum. The answer is 3.98 s and 2800 rpm.

## Limits and notes

- A threshold of 2005 avoids a sample landing exactly on the limit, where floating point would decide the count.
- Counting samples times the step is fine for a regular 100 Hz channel. For irregular channels, use the time
  between samples instead.
- asammdf can also cut, resample, concatenate, export to CSV or Parquet and apply DBC files to CAN logs
  (`extract_bus_logging`); this example does not use them.
- The GUI (`asammdf[gui]`) is a separate install and is not needed here.

Ran on 2026-12-08: PASS, 3.98 s above 2005 rpm and a maximum of 2800 rpm from the saved MDF4 file (about 8 s).
