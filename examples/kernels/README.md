# GPU kernels with an agent

The `/kernels` page's harness, after the workflow Nebius described for its GPU MODE submissions: define the
operation, let an agent write candidate kernels, and keep only what a fixed harness checks and times.

- `boards.py`: four of GPU MODE's beginner boards (VectorSum, PrefixSum, Grayscale, Histogram), each with its
  buffers, sizes, reference, check and a correct but slow starter kernel. Plain Python: the backend reads it too.
- `run_kernel.py`: compiles a submission's Metal source with `torch.mps.compile_shader`, checks every output
  position at each size, then times it against PyTorch, run by run in turn, and scores the geometric mean speed-up.

A submission is Metal source plus a plan (the kernels to dispatch, each with a thread count written in `n` and a
threadgroup size). Every kernel takes the same four buffers: the input, the output, `n`, and a scratch buffer of
n + 4096 elements, zeroed before each run.

It needs PyTorch with MPS (an Apple-silicon GPU), so it runs with the LoRA lab's environment
(`tools/setup-envs.sh lora`). By hand, from this folder:

```sh
python3 -c "import json, boards; s = boards.BOARDS['grayscale']['starter']; print(json.dumps({'board': 'grayscale', **s}))" \
  | ../lora/.venv/bin/python run_kernel.py
```

The backend runs it as a subprocess with none of its keys and a time limit, and the model's output is only ever
Metal source: a shader can read and write the buffers it is given and nothing else.
