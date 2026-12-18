"""4-bit serving, measured on this machine: how much quality each number format costs a model (the recipes in
Nebius's VR-SparseQuant work, scored by WikiText-2 perplexity) and how one projection's speed depends on its call
shape (how many tokens each multiply takes).

examples/lora/bench_quant.py does the work in the LoRA environment (PyTorch), as a subprocess, one job at a time: a
second would share the same GPU and spoil both timings. A model is downloaded from Hugging Face on its first run
(the page says how large it is first) and kept in generated/lora/models/. Everything is local and costs nothing.
"""
from __future__ import annotations

import json
import threading
from typing import Any, Callable, Iterator

from ..core.errors import ApiError
from .lora import FOLDER, LoraService, run_job
from .runs import Run, RunStreamer

RUN_TIMEOUT_S = 3600
PRUNE_TIMEOUT_S = 600
# id: (folder in generated/lora/models, Hugging Face repo, label)
MODELS = {
    "smollm2-135m": ("SmolLM2-135M-Instruct", "HuggingFaceTB/SmolLM2-135M-Instruct",
                     "SmolLM2 135M Instruct (Apache 2.0, 270 MB, the LoRA lab's model)"),
    "qwen3.5-0.8b": ("Qwen3.5-0.8B-Base", "Qwen/Qwen3.5-0.8B-Base", "Qwen3.5 0.8B Base (Apache 2.0, 1.75 GB)"),
    "qwen3.5-4b": ("Qwen3.5-4B-Base", "Qwen/Qwen3.5-4B-Base",
                   "Qwen3.5 4B Base (Apache 2.0, 9.3 GB, the model in Nebius's results)"),
}
RECIPES = ("bf16", "w4a16", "w4a4", "vr-sparsequant")
LAYERS = ("q_proj", "o_proj", "gate_proj", "up_proj", "down_proj")
DTYPES = ("float32", "bfloat16", "float16")

Runner = Callable[[list[str], str, Callable[[dict], None], threading.Event, float], int]


class QuantBench:
    def __init__(self, lora: LoraService, streamer: RunStreamer | None = None, runner: Runner | None = None):
        self.lora, self.streamer = lora, streamer
        self.runner = runner or lora.runner
        self.script = FOLDER / "bench_quant.py"
        self.gpu = lora.gpu  # one run on the GPU at a time, across the labs
        self.data_dir = lora.root / "data"

    def ready(self) -> bool:
        return self.lora.python.exists()

    def info(self) -> dict[str, Any]:
        return {
            "ready": self.ready(), "busy": self.gpu.locked(),
            "setup": "tools/setup-envs.sh lora",
            "models": [{"id": k, "label": label, "repo": repo,
                        "on_disk": any((self.lora.models_dir / folder).glob("*.safetensors"))}
                       for k, (folder, repo, label) in MODELS.items()],
            "wikitext": (self.data_dir / "wikitext-2-raw-v1-test.txt").exists(),
            "recipes": list(RECIPES), "layers": list(LAYERS), "dtypes": list(DTYPES),
        }

    def run(self, job: dict[str, Any]) -> Iterator[str]:
        """A perplexity or call-shape measurement, streamed as it goes."""
        self.lora._ready()
        if job.get("model") not in MODELS:
            raise ApiError(400, "invalid_request", f"Choose one of: {', '.join(MODELS)}.")
        folder, repo, _ = MODELS[job["model"]]
        task = {k: v for k, v in job.items() if k != "model"} | {
            "model_dir": str(self.lora.models_dir / folder), "repo": repo, "data_dir": str(self.data_dir)}

        def work(run: Run) -> None:
            if run_job(self.runner, [str(self.lora.python), str(self.script)], json.dumps(task), run, RUN_TIMEOUT_S,
                       "The measurement") is not None:
                run.publish({"type": "done"})

        return self.gpu.stream(self.streamer, work)

    def cancel(self) -> dict[str, Any]:
        return self.gpu.cancel()

    def prune(self, texts: list[str], keep: float, run: Run) -> list[str]:
        """LLMLingua-style pruning of each text by the small model, for another lab's run. Raises if the GPU is busy
        or the model does not answer."""
        got: dict[str, Any] = {}
        folder, repo, _ = MODELS["smollm2-135m"]
        job = {"action": "prune", "texts": texts, "keep": keep, "model_dir": str(self.lora.models_dir / folder),
               "repo": repo}
        with self.gpu.hold(run):
            self.runner([str(self.lora.python), str(self.script)], json.dumps(job),
                        lambda e: got.update(e) if e.get("type") in ("pruned", "error") else None, run.cancelled,
                        PRUNE_TIMEOUT_S)
        if got.get("type") != "pruned":
            raise RuntimeError(got.get("message") or "The pruning model did not answer.")
        return got["texts"]
