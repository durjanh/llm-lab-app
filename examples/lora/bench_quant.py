"""Two measurements behind 4-bit serving, on this machine's GPU: how a model's quality changes with the number format
(Nebius's VR-SparseQuant recipes against dense FP4), and how one projection's speed changes with its call shape.

The backend runs this in examples/lora/.venv (PyTorch). It reads one job as a JSON line on stdin and writes JSON lines
on stdout. Run it by hand with, for example:

    echo '{"action": "shapes", "model_dir": "../../generated/lora/models/SmolLM2-135M-Instruct"}' | .venv/bin/python bench_quant.py

Jobs:
    {"action": "perplexity", "model_dir": ..., "data_dir": ..., "recipes": [...], "tokens": 16384, "window": 1024}
        WikiText-2 perplexity for each recipe. bf16: the model as published. w4a16: weights in FP4 (groups of 32),
        activations untouched. w4a4: weights and activations in dense FP4 (groups of 16). vr-sparsequant: weights in
        FP4 (groups of 32) after smoothing, activations as two 2:4 sparse FP4 streams with p chosen per layer.
    {"action": "shapes", "model_dir": ..., "layer": "down_proj", "dtypes": [...], "tokens": [...]}
        One projection's weight, multiplied by 1 to 32,768 tokens at a time: time, useful TFLOP/s and GB/s.
    {"action": "kvcache", "model_dir": ..., "data_dir": ..., "policies": [...], "tokens": 2048, "budget": 256}
        WikiText-2 perplexity read a token at a time, with the KV cache kept whole or compressed after every step:
        a sliding window, attention sinks with a window (StreamingLLM), heavy hitters with recent tokens (H2O), or
        every key and value rounded to 8 or 4 bits.
    {"action": "prune", "model_dir": ..., "texts": [...], "keep": 0.4}
        LLMLingua-style compression: each text keeps the share `keep` of its tokens that the model finds most
        surprising (the least predictable carry the most information), in their order.

The formats are simulated (values rounded as the format would round them, then computed in bfloat16): Apple GPUs have
no FP4 arithmetic, so this measures what a format costs in quality, not the speed it buys on hardware made for it.
"""
from __future__ import annotations

import json
import math
import os
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import serve_lora  # noqa: E402  (beside this script: the encoder the endpoint uses)

RECIPES = ("bf16", "w4a16", "w4a4", "vr-sparsequant")
P_CHOICES = (0.25, 0.4, 0.5, 0.65, 0.85)  # the slides show 0.85 for one layer and 0.40 for another
SMOOTHING = 0.5  # SmoothQuant's alpha: how much of the activations' range moves into the weights
WIKITEXT = ("https://datasets-server.huggingface.co/rows?dataset=Salesforce%2Fwikitext&config=wikitext-2-raw-v1"
            "&split=test&offset={offset}&length=100")


def emit(event: dict[str, Any]) -> None:
    print(json.dumps(event), flush=True)


def progress(step: str) -> None:
    emit({"type": "progress", "step": step})


def wikitext(data_dir: Path) -> str:
    """The WikiText-2 test set as one text, fetched once (as JSON rows, about 1 MB) and kept in `data_dir`."""
    path = data_dir / "wikitext-2-raw-v1-test.txt"
    if path.exists():
        return path.read_text()
    progress("Fetching the WikiText-2 test set from Hugging Face (once)")
    rows: list[str] = []
    offset = 0
    while True:
        with urllib.request.urlopen(WIKITEXT.format(offset=offset), timeout=30) as reply:  # noqa: S310 (fixed URL)
            page = json.load(reply)
        rows += [r["row"]["text"] for r in page["rows"]]
        offset += len(page["rows"])
        if not page["rows"] or offset >= page["num_rows_total"]:
            break
    data_dir.mkdir(parents=True, exist_ok=True)
    text = "".join(rows)
    path.write_text(text)
    return text


def ensure_model(job: dict[str, Any]) -> Path:
    """The model's folder, downloaded from Hugging Face on first use (public models, no sign-in needed)."""
    model_dir = Path(job["model_dir"])
    if not any(model_dir.glob("*.safetensors")):
        from huggingface_hub import snapshot_download

        progress(f"Downloading {job['repo']} (once; it is kept in {model_dir})")
        snapshot_download(job["repo"], local_dir=model_dir,
                          allow_patterns=["*.json", "*.safetensors", "merges.txt", "vocab.json", "LICENSE"])
    return model_dir


def device(torch: Any) -> str:
    return "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"


def load(torch: Any, model_dir: Path, dev: str) -> tuple[Any, Any]:
    from transformers import AutoModelForCausalLM, AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(model_dir)
    model = AutoModelForCausalLM.from_pretrained(model_dir, dtype=torch.bfloat16).to(dev).eval()
    return model, tokenizer


def layers(torch: Any, model: Any) -> list[tuple[str, Any]]:
    """The linear layers a format applies to: every one but the output head (and any vision tower)."""
    return [(n, m) for n, m in model.named_modules()
            if isinstance(m, torch.nn.Linear) and "lm_head" not in n and "visual" not in n
            and m.in_features % 32 == 0]


def calibrate(torch: Any, model: Any, ids: Any, window: int) -> tuple[dict[str, Any], dict[str, Any]]:
    """Each layer's largest input per channel, and a sample of its inputs, from calibration text the score never
    sees."""
    peaks: dict[str, Any] = {}
    samples: dict[str, Any] = {}
    hooks = []
    for name, m in layers(torch, model):
        def hook(_m: Any, args: Any, name: str = name) -> None:
            rows = args[0].detach().reshape(-1, args[0].shape[-1])
            x = rows.abs().amax(0).float()
            peaks[name] = torch.maximum(peaks[name], x) if name in peaks else x
            samples.setdefault(name, rows[:: max(1, rows.shape[0] // 64)][:64].float())
        hooks.append(m.register_forward_pre_hook(hook))
    with torch.no_grad():
        for start in range(0, ids.shape[1] - 1, window):
            model(ids[:, start:start + window])
    for h in hooks:
        h.remove()
    return peaks, samples


def apply_recipe(torch: Any, model: Any, recipe: str, calib: Any, window: int) -> list[Any]:
    """Rounds the weights for `recipe` and hooks its activation format onto every layer. Returns the hooks, and
    records each layer's choice of p in `model.vr_p` for vr-sparsequant."""
    hooks: list[Any] = []
    if recipe == "bf16":
        return hooks
    group = 16 if recipe == "w4a4" else 32
    peaks, samples = calibrate(torch, model, calib, window) if recipe == "vr-sparsequant" else ({}, {})
    model.vr_p = {}
    with torch.no_grad():
        for name, m in layers(torch, model):
            w = m.weight.data.float()
            smooth = None
            if recipe == "vr-sparsequant":
                # SmoothQuant: divide each input channel by s and multiply the weight's column by s, the same
                # product in full precision, but the activations' outliers move into the weights, which take them
                # better: s = max|x|^a / max|w|^(1-a).
                wmax = w.abs().amax(0).clamp_min(1e-5)
                smooth = (peaks[name].clamp_min(1e-5) ** SMOOTHING / wmax ** (1 - SMOOTHING)).clamp(1e-2, 1e2)
                w = w * smooth
            m.weight.data = serve_lora.encode(torch, w, "fp4", block=group).to(m.weight.dtype)
            if recipe == "w4a16":
                continue
            if recipe == "w4a4":
                hooks.append(m.register_forward_pre_hook(
                    lambda _m, a: (serve_lora.encode(torch, a[0], "fp4", block=16), *a[1:])))
                continue
            # VR-SparseQuant: p chosen per layer, the one that encodes that layer's calibration inputs best.
            probe = samples[name] / smooth
            errors = {p: float((probe - serve_lora.encode(torch, probe, "vr-sparsequant", p, 32)).norm())
                      for p in P_CHOICES}
            p = min(errors, key=errors.get)
            model.vr_p[name] = p
            s = smooth.to(m.weight.device, m.weight.dtype)
            hooks.append(m.register_forward_pre_hook(
                lambda _m, a, s=s, p=p: (serve_lora.encode(torch, a[0] / s, "vr-sparsequant", p, 32), *a[1:])))
    return hooks


def perplexity(job: dict[str, Any]) -> None:
    import torch

    dev = device(torch)
    model_dir = ensure_model(job)
    text = wikitext(Path(job["data_dir"]))
    tokens, window = int(job.get("tokens", 16384)), int(job.get("window", 1024))
    recipes = [r for r in job.get("recipes", RECIPES) if r in RECIPES]
    progress(f"Loading {model_dir.name} on {dev.upper()}")
    _, tokenizer = load(torch, model_dir, "cpu")
    ids = tokenizer(text, return_tensors="pt")["input_ids"]
    score_ids = ids[:, :tokens].to(dev)
    calib_ids = ids[:, -4 * window:].to(dev)  # the end of the test set: text the score never reads
    emit({"type": "setup", "device": dev, "model": model_dir.name, "tokens": int(score_ids.shape[1]),
          "window": window, "recipes": recipes})
    for recipe in recipes:
        started = time.perf_counter()
        model, _ = load(torch, model_dir, dev)  # a fresh copy: each recipe rounds the weights in place
        progress(f"{recipe}: {'rounding weights and calibrating' if recipe != 'bf16' else 'as published'}")
        hooks = apply_recipe(torch, model, recipe, calib_ids, window)
        nll, count = 0.0, 0
        with torch.no_grad():
            for start in range(0, score_ids.shape[1] - 1, window):
                chunk = score_ids[:, start:start + window + 1]
                if chunk.shape[1] < 2:
                    break
                logits = model(chunk[:, :-1]).logits.float()
                loss = torch.nn.functional.cross_entropy(logits.reshape(-1, logits.shape[-1]), chunk[:, 1:].reshape(-1),
                                                         reduction="sum")
                nll += float(loss)
                count += chunk.shape[1] - 1
        for h in hooks:
            h.remove()
        ps = list(getattr(model, "vr_p", {}).values())
        emit({"type": "recipe", "recipe": recipe, "perplexity": round(math.exp(nll / count), 3), "tokens": count,
              "seconds": round(time.perf_counter() - started, 1),
              "p_chosen": {str(p): ps.count(p) for p in sorted(set(ps))} if ps else None})
        del model
        if dev == "mps":
            torch.mps.empty_cache()
    emit({"type": "result"})


def shapes(job: dict[str, Any]) -> None:
    import torch

    dev = device(torch)
    from safetensors import safe_open

    model_dir = ensure_model(job)
    layer = job.get("layer", "down_proj")
    weight = None
    for f in sorted(model_dir.glob("*.safetensors")):
        with safe_open(f, "pt") as st:
            names = [n for n in st.keys() if n.endswith(f"{layer}.weight") and "visual" not in n]
            if names:
                weight = st.get_tensor(names[0])
                emit({"type": "setup", "device": dev, "model": model_dir.name, "layer": names[0],
                      "out_features": weight.shape[0], "in_features": weight.shape[1]})
                break
    if weight is None:
        raise RuntimeError(f"No {layer} weight in {model_dir.name}.")
    out_f, in_f = weight.shape
    tokens = job.get("tokens") or [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768]
    for dtype_name in job.get("dtypes", ["float32", "bfloat16", "float16"]):
        dtype = getattr(torch, dtype_name)
        w = weight.to(dev, dtype)
        size = torch.finfo(dtype).bits // 8
        for m in tokens:
            x = torch.randn(m, in_f, device=dev, dtype=dtype)
            for _ in range(3):
                torch.nn.functional.linear(x, w)
            sync(torch, dev)
            runs = max(3, min(200, int(2e9 / max(1, 2 * m * in_f * out_f))))  # about the same work per point
            times = []
            for _ in range(5):
                t = time.perf_counter()
                for _ in range(runs):
                    torch.nn.functional.linear(x, w)
                sync(torch, dev)
                times.append((time.perf_counter() - t) / runs)
            sec = sorted(times)[len(times) // 2]
            moved = (out_f * in_f + m * in_f + m * out_f) * size
            emit({"type": "point", "dtype": dtype_name, "tokens": m, "us": round(sec * 1e6, 2),
                  "tflops": round(2 * m * in_f * out_f / sec / 1e12, 4), "gbps": round(moved / sec / 1e9, 1)})
        del w
    emit({"type": "result"})


KV_POLICIES = ("full", "window", "sinks", "h2o", "int8", "fp4")
SINKS = 4  # StreamingLLM keeps the first few tokens: attention leans on them whatever they say


def round_kv(torch: Any, t: Any, bits: str) -> Any:
    """Keys or values rounded per token and head (one scale over the head's dimensions), as an 8-bit integer or a
    4-bit float would store them."""
    if bits == "fp4":
        return serve_lora.encode(torch, t, "fp4", block=t.shape[-1])
    s = t.abs().amax(-1, keepdim=True).clamp_min(1e-8) / 127
    return torch.round(t / s) * s


def kvcache(job: dict[str, Any]) -> None:
    """Perplexity with a compressed KV cache. The text is read one token at a time, as decoding reads its own
    output, and after each step the cache is cut back to `budget` tokens by the policy (or rounded): what the model
    can still attend to is what the policy kept."""
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer, DynamicCache

    dev = device(torch)
    model_dir = ensure_model(job)
    text = wikitext(Path(job["data_dir"]))
    tokens, budget = int(job.get("tokens", 2048)), int(job.get("budget", 256))
    policies = [p for p in job.get("policies", KV_POLICIES) if p in KV_POLICIES]
    tokenizer = AutoTokenizer.from_pretrained(model_dir)
    model = AutoModelForCausalLM.from_pretrained(model_dir, dtype=torch.float32,
                                                 attn_implementation="eager").to(dev).eval()
    ids = tokenizer(text, return_tensors="pt")["input_ids"][:, :tokens].to(dev)
    cfg = model.config
    per_token = 2 * cfg.num_hidden_layers * cfg.num_key_value_heads * (cfg.hidden_size // cfg.num_attention_heads) * 2
    emit({"type": "setup", "device": dev, "model": model_dir.name, "tokens": int(ids.shape[1]), "budget": budget,
          "kv_bytes_per_token": per_token, "layers": cfg.num_hidden_layers, "kv_heads": cfg.num_key_value_heads})
    for policy in policies:
        started = time.perf_counter()
        progress(f"{policy}: reading {ids.shape[1]:,} tokens one at a time")
        cache = DynamicCache()
        scores: list[Any] = []  # H2O: each layer's attention received so far, per cached token
        nll, count, kept = 0.0, 0, 0
        with torch.no_grad():
            for t in range(ids.shape[1] - 1):
                length = cache.get_seq_length()
                out = model(ids[:, t:t + 1], past_key_values=cache, use_cache=True, output_attentions=policy == "h2o",
                            position_ids=torch.tensor([[t]], device=dev),
                            attention_mask=torch.ones(1, length + 1, dtype=torch.long, device=dev))
                nll += float(torch.nn.functional.cross_entropy(out.logits[0, -1].float(), ids[0, t + 1]))
                count += 1
                if policy == "h2o":
                    for i, a in enumerate(out.attentions):
                        got = a[0, :, -1].sum(0)  # attention this step gave each cached token, over all heads
                        if i == len(scores):
                            scores.append(got.clone())
                        else:  # a slot for the token just added, then this step's attention on top
                            scores[i] = torch.cat([scores[i], got.new_zeros(1)]) + got
                if policy in ("int8", "fp4"):
                    for layer in cache.layers:  # the newest entry, stored as the format would store it
                        layer.keys[:, :, -1:] = round_kv(torch, layer.keys[:, :, -1:], policy)
                        layer.values[:, :, -1:] = round_kv(torch, layer.values[:, :, -1:], policy)
                n = cache.get_seq_length()
                if policy in ("window", "sinks", "h2o") and n > budget:
                    if policy == "window":
                        keep = torch.arange(n - budget, n, device=dev)
                    elif policy == "sinks":
                        keep = torch.cat([torch.arange(SINKS, device=dev), torch.arange(n - budget + SINKS, n,
                                                                                        device=dev)])
                    for i, layer in enumerate(cache.layers):
                        if policy == "h2o":  # half the budget for the most attended-to tokens, half for the newest
                            recent = budget // 2
                            heavy = scores[i][: n - recent].topk(budget - recent).indices.sort().values
                            keep = torch.cat([heavy, torch.arange(n - recent, n, device=dev)])
                            scores[i] = scores[i][keep]
                        layer.keys, layer.values = layer.keys[:, :, keep], layer.values[:, :, keep]
                kept = cache.get_seq_length()
        bits = 1 if policy == "int8" else 0.5 if policy == "fp4" else 2
        emit({"type": "policy", "policy": policy, "perplexity": round(math.exp(nll / count), 3), "tokens": count,
              "kept_tokens": kept, "kv_mb": round(kept * per_token / 2 * bits / 1e6, 2),
              "seconds": round(time.perf_counter() - started, 1)})
    emit({"type": "result"})


def prune(job: dict[str, Any]) -> None:
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    dev = device(torch)
    model_dir = ensure_model(job)
    keep = float(job.get("keep", 0.4))
    tokenizer = AutoTokenizer.from_pretrained(model_dir)
    model = AutoModelForCausalLM.from_pretrained(model_dir, dtype=torch.float32).to(dev).eval()
    out, before, after = [], 0, 0
    for text in job.get("texts", []):
        ids = tokenizer(text, return_tensors="pt", add_special_tokens=False)["input_ids"][:, :8000].to(dev)
        n = ids.shape[1]
        if n < 8:
            out.append(text)
            continue
        with torch.no_grad():
            logp = torch.log_softmax(model(ids).logits[0, :-1].float(), -1)
        surprise = torch.cat([torch.tensor([1e9], device=dev), -logp.gather(1, ids[0, 1:, None])[:, 0]])
        kept = surprise.topk(max(1, int(n * keep))).indices.sort().values
        out.append(tokenizer.decode(ids[0, kept]))
        before, after = before + n, after + len(kept)
    emit({"type": "pruned", "texts": out, "tokens_before": before, "tokens_after": after})
    emit({"type": "result"})


def sync(torch: Any, dev: str) -> None:
    if dev == "mps":
        torch.mps.synchronize()
    elif dev == "cuda":
        torch.cuda.synchronize()


def main() -> None:
    job = json.loads(sys.stdin.readline() or "{}")
    try:
        {"perplexity": perplexity, "shapes": shapes, "kvcache": kvcache, "prune": prune}[job.get("action", "shapes")](job)
    except Exception as exc:  # the page shows this
        emit({"type": "error", "message": f"{type(exc).__name__}: {exc}"})
        sys.exit(1)


if __name__ == "__main__":
    main()
