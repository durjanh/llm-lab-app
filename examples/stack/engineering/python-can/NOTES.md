# python-can

python-can is a Python library for talking to CAN buses through one API, over many adapters (SocketCAN, PEAK, Vector,
Kvaser and others) and file formats. It is LGPL-3.0 licensed, community maintained. This example uses python-can 4.6.1.

## How it does this task

- Same vehicle story as the other three tools: frames with id 0x100 carry engine speed in the first two bytes, in
  0.25 rpm steps, little endian.
- The `virtual` interface needs no hardware. Two `can.Bus` objects on the same channel name share an in-process bus,
  so one sends and the other receives. A `can.Notifier` hands each received message to a listener.
- The tool `send_speeds` sends one frame per speed, waits (up to 3 s) for them all, then decodes the bytes it
  received and returns the count and the mean. So a lost frame would change the answer.
- The library check sends 100, 200.25 and 300.5 rpm and wants the same three values back, which also checks the
  0.25 rpm step.
- The task: send 1000, 1500, 2000, 2500 and 3000 rpm. The mean the receiver saw is 2000 rpm.

## Limits and notes

- The virtual bus is only a stand-in: it has no bit timing, arbitration or error frames. Real hardware needs an
  adapter and its driver.
- The virtual bus connects buses inside one process, which is all this example needs.
- The Notifier runs a thread, so the tool stops it and shuts both buses down each call.

Ran on 2026-12-08: PASS, 5 of 5 frames received, mean 2000 rpm (about 5 s).
