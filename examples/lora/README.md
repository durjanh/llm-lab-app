# LoRA fine-tuning on this machine

`run_lora.py` fine-tunes a small open model (SmolLM2 135M or 360M Instruct, Apache 2.0) with LoRA, so that it
turns invented customer emails into one JSON object in a fixed shape. `lora_data.py` writes the emails and their
right answers and scores the model, so every score is checked by code, not by a model. The lab's `/lora` page runs it
as a subprocess, and `publish_adapter.py` uploads a saved adapter to Hugging Face.

It needs PyTorch, which the lab's main `.venv` must not get, so it has its own environment in this folder.
`lora_data.py` has no PyTorch, so the backend imports it too.

## What you need

- Python 3.12.
- Apple silicon (MPS), an NVIDIA GPU (CUDA) or the CPU. A training run takes a few minutes on an M-series Mac.
- About 1 GB for the environment. The base models (270 MB or 720 MB) download on first use, with no sign-in, into
  `generated/lora/`.

## Set up

From the repo root:

```sh
tools/setup-envs.sh lora
```

It does the same as `cd examples/lora && python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt`.

## Run it

With the backend running (`python -m backend --budget 1`), open http://localhost:8000/lora. Choose the rank, alpha,
layers, learning rate and steps, and press Train. The page shows the loss falling and the scores before and after.
Adapters are kept in `generated/lora/`.

To run it without the lab:

```sh
cd examples/lora
echo '{"action": "train", "steps": 60}' | .venv/bin/python run_lora.py
```

It prints one JSON line per stage and training step, then the result. The script's docstring lists every job field.
QLoRA (`"quantize": "4bit"`) needs an NVIDIA GPU, so on a Mac the page trains plain LoRA.

## From checkpoint to endpoint: serve an adapter

`serve_lora.py` turns a saved adapter into an OpenAI-compatible endpoint on this machine, in three steps the
`/lora` page runs:

1. **Package**: fold the adapter into the base weights, save them with the tokenizer and chat template, pin every
   file by its SHA-256 in `manifest.json` with the runtime's versions, and check the package before any traffic:
   the chat template, batched answers against single ones, streamed text against the whole answer, the output
   parser, and stopping at the end of the turn. Packages are kept in `generated/lora/packages/<adapter>/`.
2. **Serve**: on the GPU (Apple MPS or CUDA) or the CPU, in float32, bfloat16 or float16, with batches of up to
   1 to 64 requests and the KV cache on or off. Number formats are simulated (values rounded as the format would,
   then computed at the chosen precision; Apple GPUs have no 4-bit arithmetic): FP4 weights, and activations as
   dense FP4, paired 4:8 or elementwise 2:4 sparse FP4, or VR-SparseQuant's two sparse streams on two grids (our
   reading of Nebius's slides, with its fine grid `p` as a setting). It refuses a package whose files no longer match their pins. It
   listens on `127.0.0.1:8097` only, refuses requests from browsers, and exits when its stdin closes, so it never
   outlives the backend that started it. Greedy decoding only; no tools.
3. **Replay**: the backend sends held-out emails at rising concurrency through the `openai` client and measures
   each level as the AgentX benchmark does: P90 interactivity (tokens a second for one user after the first
   token) against total throughput (prompt and generated tokens a second).

Any OpenAI-compatible client can call a running endpoint:

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:8097/v1", api_key="local")
reply = client.chat.completions.create(model="lab-lora-<adapter id>",
                                       messages=[{"role": "user", "content": "..."}])
```

Without the page, both steps take one JSON job on stdin (the script's docstring lists them):

```sh
echo '{"action": "serve", "package_dir": "../../generated/lora/packages/<adapter id>", "port": 8097}' \
  | .venv/bin/python serve_lora.py
```

## Serving in four bits: formats and call shapes

`bench_quant.py` is the `/quantisation` page's work. It scores number-format recipes by WikiText-2 perplexity
(BF16, W4A16, dense W4A4 in groups of 16, and VR-SparseQuant: groups of 32, SmoothQuant smoothing and two sparse
activation streams with `p` chosen per layer), and times one projection at 1 to 32,768 tokens a call. It uses the
encoder in `serve_lora.py`. Qwen3.5 0.8B or 4B Base download from Hugging Face on first use; the WikiText-2 test set
is fetched once as JSON rows and kept in `generated/lora/data/`.

```sh
echo '{"action": "shapes", "model_dir": "../../generated/lora/models/SmolLM2-135M-Instruct"}' | .venv/bin/python bench_quant.py
```

## Publish an adapter to Hugging Face

This is optional. The page's Publish button uploads only three files: the adapter weights, `adapter_config.json`
(which names the base model by its Hub id, not a folder on your machine) and a model card written from the
adapter's own scores. The repo is private unless you untick it, and nothing is sent until you confirm.

1. At https://huggingface.co/settings/tokens, create a **Write** token, or a **fine-grained** token with *Write
   access to contents/settings of all repos under your personal namespace*.
2. Sign in. The token is kept in `~/.cache/huggingface/token` and the lab never sees it. Never paste it into a file
   in this repo, or into a chat.

   ```sh
   examples/lora/.venv/bin/hf auth login
   ```

3. Check: `tools/setup-envs.sh check-hf` says whether publishing is allowed.
4. On `/lora`, choose **publish** beside a saved adapter, check the repo name and the card, and confirm.

Without the page, `publish_adapter.py` takes one job on stdin (its docstring lists them):

```sh
echo '{"action": "whoami"}' | .venv/bin/python publish_adapter.py
```

If the upload fails with a 403, the token can read but not write: give it write access (step 1) and try again.
