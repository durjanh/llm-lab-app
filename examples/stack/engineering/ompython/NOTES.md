# OMPython

OMPython is the Python client for OpenModelica, the open-source Modelica compiler and simulator (OSMC, OSMC-PL/GPL
family licences; OMPython itself is BSD-3). It does not simulate anything itself: it sends commands to an `omc` process
over ZeroMQ. This example uses OMPython 4.1.0 and OpenModelica 1.27.1.

## How it does this task

- `omc` is not installed here, so `run.py` pulls and starts `openmodelica/openmodelica:v1.27.1-minimal` (arm64 build,
  about 1 GB on disk, 270 MB to pull) as `stack-engineering-ompython`, bound to `127.0.0.1:18970`, and removes it at
  the end. The image stays in Docker's cache. `OMC_PORT` points it at an `omc` you already run.
- `simulate_rc` loads a small Modelica model (R * C * der(v) = Vin - v), runs `simulate(...)`, and reads the capacitor
  voltage with `val(v, t)`, all through `OMCSessionPort.sendExpression`.
- The library check is one time constant: 5 (1 - e^-1) = 3.1606 V. The task is 2 kohm, 500 uF, 5 V, 2 s, so the answer
  is 5 (1 - e^-2) = 4.3233 V. The simulation gave 4.32332.

## Limits and notes

- Surprise: OMPython's own `OMCSessionDocker` expects Docker's host networking, which Docker Desktop on a Mac does not
  give you, so it cannot reach the container. Starting `omc` yourself with a published port and using `OMCSessionPort`
  works. `omc` also refuses to run as root and needs a writable working folder; as user 1000 with the default
  folder `/` it segfaulted while writing generated files, hence `--user 1000 -w /tmp`.
- `-d=zmqDangerousAcceptConnectionsFromAnywhere` is needed because the connection arrives from the Docker network. The
  published port is bound to localhost only. omc has no authentication, so never publish it more widely.
- The higher-level `ModelicaSystem` class works on files that omc can see; with `omc` in a container the model has to
  be inside it, so this example sends the model as text with `loadString`.
- The session's destructor sends `quit()`, so the session is dropped before the container is removed.

Ran on 2026-12-08: PASS, v(2 s) = 4.3233 V against 5(1 - e^-2) = 4.3233 V (about 7 s with the image already pulled).
