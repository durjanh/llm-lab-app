# scikit-rf

scikit-rf (`skrf`) is a Python toolkit for RF and microwave networks: S-parameters, cascading, de-embedding,
transmission-line media and Touchstone files. It is BSD-3 licensed and builds on NumPy, SciPy and pandas. This example
uses scikit-rf 2.3.0 with NumPy 2.5.5 and SciPy 1.18.1.

## How it does this task

- `notch` makes a 50 ohm medium over a fixed 0.1 to 3 GHz sweep (2001 points), builds a series inductor and capacitor
  to ground (`inductor ** capacitor ** short`) and shunts it across the line with `media.shunt`.
- It writes the network to a Touchstone `.s2p` file, reads that file back and finds the frequency where |S21| is lowest.
- The textbook series-resonance formula f = 1 / (2 pi sqrt(LC)) gives the expected answer. For 10 nH and 2.5 pF that is
  1.0066 GHz. The sweep is fixed so the formula is not built into the search.
- Claude gets the tool and the task in words (trap a 1 GHz interferer, L = 10 nH, C = 2.5 pF) and must report the
  simulated notch, which is a little above 1 GHz.

## Limits and notes

- The parts are ideal (no loss), so the notch is very deep and its depth depends on the sweep grid (about -55 dB here,
  -300 dB when a point lands exactly on resonance). Only the frequency is checked.
- The notch frequency is only as fine as the sweep step (about 1.5 MHz).
- Touchstone files carry a fixed number of digits, so the read-back values differ from the in-memory ones in the last
  places.

Ran on 2026-12-08: PASS, notch at 1.0063 GHz against 1.0066 GHz from the formula (about 4 s).
