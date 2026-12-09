# nidaqmx

nidaqmx is National Instruments' own Python API for NI-DAQmx, the driver for NI data acquisition hardware (analogue and
digital I/O, counters). It is MIT licensed and published by NI. This example uses nidaqmx 1.7.0.

## How it does this task

- `read_voltage` opens a `nidaqmx.Task`, adds an analogue voltage channel (`Dev1/ai0` by default, set
  `NIDAQMX_DEVICE` and `NIDAQMX_CHANNEL` to change it), sets a finite sample clock, reads N samples and returns the
  count, mean, minimum and maximum.
- The task has no fixed right answer, because it depends on what is wired to the device. The check asks that the tool
  returned 100 samples, the mean sits between the minimum and the maximum, and Claude's answer states that mean.

## Why it SKIPs here

- The package is only a wrapper over the NI-DAQmx driver, which NI ships for Windows and Linux. On macOS, `nidaqmx.Task()`
  raises `DaqNotSupportedError: NI-DAQmx Python is not supported on this platform: darwin`. So nothing can be read here.
- What does run: the package imports, and its constants match NI's C header (`AcquisitionType.FINITE` = 10178 =
  DAQmx_Val_FiniteSamps, `TerminalConfiguration.RSE` = 10083 = DAQmx_Val_RSE). The tool and agent path was written but
  could not be run, so it is untested against real or simulated hardware.
- To run it: install NI-DAQmx on Windows or Linux and set up a device. A simulated device is enough (NI MAX on Windows,
  or `nidaqmxconfig --add-sim-device` on Linux; a simulated analogue input returns a generated waveform).

Ran on 2026-12-08: SKIP, the NI-DAQmx driver does not exist for macOS; the package imports and its constants check out.
