"""From checkpoint to endpoint: packages a trained adapter, then serves it as an OpenAI-compatible endpoint on this
machine's GPU.

The backend runs this in examples/lora/.venv. It reads one job as a JSON line on stdin and writes JSON lines on stdout.

    {"action": "package", "adapter_dir": ..., "model_id": ..., "models_dir": ..., "out_dir": ..., "name": ...}
    {"action": "serve", "package_dir": ..., "port": 8097, "device": "gpu", "dtype": "float32", "max_batch": 16,
     "kv_cache": "full"}

Packaging folds the adapter into the base weights and saves them with the tokenizer and its chat template. It pins
every file by its SHA-256 in manifest.json, with the versions of the runtime, then runs the checks a serving stack
needs before any traffic: the chat template, batched against single answers, streamed against whole text, the output
parser, and stopping at the end of the turn.

Serving refuses a package whose files no longer match their pins. It loads the model on the GPU and answers
GET /v1/models and POST /v1/chat/completions (whole or streamed as server-sent events) on 127.0.0.1 only. Requests
that arrive together are decoded together, one batch at a time, because a GPU does many sequences' work in about the
time of one. It exits when its stdin closes, so it never outlives the backend that started it.

The HTTP server and the batcher need only the standard library, so the lab's tests run them with a fake decoder.
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import queue
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable

os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import lora_data  # noqa: E402  (beside this script)

DEFAULT_TOKENS = 128  # the email task's answers take 60 to 90 tokens
MAX_TOKENS = 512
MAX_PROMPT_TOKENS = 4096
MAX_BODY = 1_000_000
GATHER_S = 0.01  # after the first request arrives, how long the batcher waits for others to join its batch
DTYPES = ("float32", "float16", "bfloat16")
KV_POLICIES = ("full", "off")
# Number formats, simulated: values are rounded as the format would round them, then computed at the chosen
# precision. Apple GPUs have no FP4 or sparse arithmetic, so this shows the quality cost, not the speed.
WEIGHTS = ("as-trained", "fp4")
ACTIVATIONS = ("as-trained", "fp4", "paired-4-8", "elementwise-2-4", "vr-sparsequant")
FP4_GRID = (0.0, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0, 6.0)  # every magnitude an E2M1 4-bit float can hold
FP4_BLOCK = 16  # values that share one scale, as NVFP4 groups them


def emit(event: dict[str, Any]) -> None:
    print(json.dumps(event), flush=True)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


# ----- requests and the batcher (standard library only) -----

class Request:
    """One chat completion on its way through the batcher. The decoder pushes text as it is made; the HTTP thread
    reads it from `events`. `cancelled` is set when the client has gone, so the decoder can stop its row."""

    def __init__(self, prompt: str, max_tokens: int):
        self.id = "chatcmpl-" + uuid.uuid4().hex[:24]
        self.prompt, self.max_tokens = prompt, max_tokens
        self.events: queue.Queue[tuple[str, Any]] = queue.Queue()
        self.arrived = time.perf_counter()
        self.cancelled = threading.Event()
        self.decoded = ""  # the whole answer decoded in one go at the end, to check the streamed pieces against

    def push(self, text: str) -> None:
        self.events.put(("text", text))

    def finish(self, reason: str, prompt_tokens: int, completion_tokens: int) -> None:
        self.events.put(("end", {"finish_reason": reason, "prompt_tokens": prompt_tokens,
                                 "completion_tokens": completion_tokens}))

    def fail(self, message: str) -> None:
        self.events.put(("error", message))


Decode = Callable[[list[Request]], int]  # decodes a batch, pushing text to each request; returns the tokens made


class Batcher:
    """Hands queued requests to the decoder in batches of up to `max_batch`. A batch runs until all of its requests
    have finished; whatever arrives meanwhile waits for the next one (static batching: engines such as vLLM instead
    let a new request join the running batch at the next token)."""

    def __init__(self, decode: Decode, max_batch: int, log: Callable[[dict[str, Any]], None] = emit):
        self.decode, self.max_batch, self.log = decode, max(1, max_batch), log
        self.queue: queue.Queue[Request | None] = queue.Queue()
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def submit(self, request: Request) -> None:
        self.queue.put(request)

    def stop(self) -> None:
        self.queue.put(None)
        self.thread.join(5)

    def gather(self, first: Request) -> tuple[list[Request], bool]:
        """The first request and any that join it within GATHER_S, up to max_batch; and whether a stop came."""
        batch, deadline = [first], time.perf_counter() + GATHER_S
        while len(batch) < self.max_batch:
            try:
                nxt = self.queue.get(timeout=max(0.0, deadline - time.perf_counter()))
            except queue.Empty:
                break
            if nxt is None:
                return batch, True
            batch.append(nxt)
        return batch, False

    def run(self) -> None:
        stopping = False
        while not stopping:
            first = self.queue.get()
            if first is None:
                return
            batch, stopping = self.gather(first)
            batch = [r for r in batch if not r.cancelled.is_set()]
            if not batch:
                continue
            started = time.perf_counter()
            try:
                tokens = self.decode(batch)
            except Exception as exc:  # the clients hear about it; the server carries on
                tokens = 0
                for r in batch:
                    r.fail(f"{type(exc).__name__}: {exc}")
            self.log({"type": "batch", "size": len(batch), "tokens": tokens,
                      "seconds": round(time.perf_counter() - started, 3),
                      "waited_ms": round((started - min(r.arrived for r in batch)) * 1000, 1)})


# ----- the OpenAI-compatible HTTP server (standard library only) -----

class BadRequest(Exception):
    def __init__(self, status: int, message: str, code: str = "invalid_request_error"):
        super().__init__(message)
        self.status, self.message, self.code = status, message, code


def read_messages(body: dict[str, Any]) -> list[dict[str, str]]:
    """The chat messages, as role and text. Content may be a string or a list of text parts, as OpenAI allows."""
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages:
        raise BadRequest(400, "messages must be a non-empty list.")
    out = []
    for m in messages:
        if not isinstance(m, dict) or m.get("role") not in ("system", "user", "assistant"):
            raise BadRequest(400, "Each message needs a role of system, user or assistant.")
        content = m.get("content")
        if isinstance(content, list):
            parts = [p.get("text") for p in content if isinstance(p, dict) and p.get("type") == "text"]
            if len(parts) != len(content) or not all(isinstance(p, str) for p in parts):
                raise BadRequest(400, "This endpoint reads text only.")
            content = "".join(parts)
        if not isinstance(content, str):
            raise BadRequest(400, "Each message's content must be text.")
        out.append({"role": m["role"], "content": content})
    return out


def read_max_tokens(body: dict[str, Any]) -> int:
    value = body.get("max_completion_tokens", body.get("max_tokens", DEFAULT_TOKENS))
    if value is None:
        return DEFAULT_TOKENS
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= MAX_TOKENS:
        raise BadRequest(400, f"max_tokens must be a whole number from 1 to {MAX_TOKENS}.")
    return value


def make_server(port: int, batcher: Batcher, model: str, render: Callable[[list[dict[str, str]]], str],
                host: str = "127.0.0.1") -> ThreadingHTTPServer:
    """The endpoint. Only this machine may call it: the Host header must name it, and requests from a browser (which
    carry an Origin) are refused, so a web page cannot use the GPU through it. JSON bodies only, which a page cannot
    send across origins without a preflight that is never answered."""
    allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args: Any) -> None:  # stdout is for JSON events; nothing to say per request
            return

        def send_json(self, status: int, payload: dict[str, Any], close: bool = False) -> None:
            data = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            if close:
                self.send_header("Connection", "close")
                self.close_connection = True
            self.end_headers()
            self.wfile.write(data)

        def refuse(self, err: BadRequest) -> None:
            # The body may not have been read, so the connection is closed rather than reused: what is left of the
            # body would otherwise be read as the next request.
            self.send_json(err.status, {"error": {"message": err.message, "type": err.code, "code": err.code}},
                           close=True)

        def guard(self) -> None:
            if self.headers.get("Host", "") not in allowed:
                raise BadRequest(403, "Only this machine may call this endpoint.", "forbidden")
            if self.headers.get("Origin"):
                raise BadRequest(403, "Browsers may not call this endpoint.", "forbidden")

        def do_GET(self) -> None:  # noqa: N802 (the standard library's name)
            try:
                self.guard()
                if self.path == "/v1/models":
                    self.send_json(200, {"object": "list", "data": [
                        {"id": model, "object": "model", "created": int(time.time()), "owned_by": "llm-lab"}]})
                elif self.path == "/health":
                    self.send_json(200, {"ok": True, "model": model})
                else:
                    raise BadRequest(404, "Not found.", "not_found")
            except BadRequest as err:
                self.refuse(err)

        def do_POST(self) -> None:  # noqa: N802
            try:
                self.guard()
                if self.path != "/v1/chat/completions":
                    raise BadRequest(404, "Not found.", "not_found")
                if not self.headers.get("Content-Type", "").startswith("application/json"):
                    raise BadRequest(415, "Send JSON (Content-Type: application/json).")
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= MAX_BODY:
                    raise BadRequest(413 if length else 400, "The request body is empty or too large.")
                try:
                    body = json.loads(self.rfile.read(length))
                except (ValueError, UnicodeDecodeError):
                    raise BadRequest(400, "The body is not valid JSON.") from None
                if not isinstance(body, dict):
                    raise BadRequest(400, "The body must be a JSON object.")
                if body.get("model") != model:
                    raise BadRequest(404, f"This endpoint serves {model}.", "model_not_found")
                if body.get("n", 1) != 1:
                    raise BadRequest(400, "n must be 1.")
                if body.get("tools"):
                    raise BadRequest(400, "This model was not trained to call tools.")
                try:
                    prompt = render(read_messages(body))
                except BadRequest:
                    raise
                except Exception as exc:  # the chat template refused these messages
                    raise BadRequest(400, f"The chat template could not render these messages: {exc}") from None
                request = Request(prompt, read_max_tokens(body))
                stream = bool(body.get("stream"))
                usage_in_stream = bool((body.get("stream_options") or {}).get("include_usage"))
            except BadRequest as err:
                self.refuse(err)
                return
            batcher.submit(request)
            try:
                if stream:
                    self.stream(request, usage_in_stream)
                else:
                    self.whole(request)
            except (BrokenPipeError, ConnectionResetError):  # the client went: stop decoding its row
                request.cancelled.set()

        def whole(self, request: Request) -> None:
            parts: list[str] = []
            while True:
                kind, value = request.events.get()
                if kind == "text":
                    parts.append(value)
                elif kind == "error":
                    self.send_json(500, {"error": {"message": value, "type": "server_error", "code": "server_error"}})
                    return
                else:
                    self.send_json(200, {
                        "id": request.id, "object": "chat.completion", "created": int(time.time()), "model": model,
                        "choices": [{"index": 0, "message": {"role": "assistant", "content": "".join(parts)},
                                     "finish_reason": value["finish_reason"]}],
                        "usage": usage(value)})
                    return

        def stream(self, request: Request, usage_in_stream: bool) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            created = int(time.time())

            def chunk(delta: dict[str, Any], finish: str | None = None) -> dict[str, Any]:
                return {"id": request.id, "object": "chat.completion.chunk", "created": created, "model": model,
                        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}

            self.event(chunk({"role": "assistant", "content": ""}))
            while True:
                kind, value = request.events.get()
                if kind == "text":
                    self.event(chunk({"content": value}))
                elif kind == "error":
                    self.event({"error": {"message": value, "type": "server_error", "code": "server_error"}})
                    break
                else:
                    self.event(chunk({}, value["finish_reason"]))
                    if usage_in_stream:
                        self.event({"id": request.id, "object": "chat.completion.chunk", "created": created,
                                    "model": model, "choices": [], "usage": usage(value)})
                    break
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
            self.close_connection = True

        def event(self, payload: dict[str, Any]) -> None:
            self.wfile.write(b"data: " + json.dumps(payload).encode() + b"\n\n")
            self.wfile.flush()

    server = QuietServer((host, port), Handler)
    server.daemon_threads = True
    return server


class QuietServer(ThreadingHTTPServer):
    """Says nothing when a client hangs up mid-answer, which is normal for streams; other errors still print."""

    def handle_error(self, request: Any, client_address: Any) -> None:
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


def usage(end: dict[str, Any]) -> dict[str, int]:
    return {"prompt_tokens": end["prompt_tokens"], "completion_tokens": end["completion_tokens"],
            "total_tokens": end["prompt_tokens"] + end["completion_tokens"]}


# ----- the model (PyTorch) -----

def e4m3(torch: Any, s: Any) -> Any:
    """Rounds positive scales to 8-bit floats with three mantissa bits (E4M3), as NVFP4 stores them."""
    m, e = torch.frexp(s)
    return torch.ldexp(torch.round(m * 16) / 16, e)


def on_fp4(torch: Any, x: Any, scale: Any) -> Any:
    """The nearest values on the FP4 grid at `scale`."""
    grid = torch.tensor(FP4_GRID, dtype=x.dtype, device=x.device)
    y = x / scale
    return y.sign() * grid[(y.abs()[..., None] - grid).abs().argmin(-1)] * scale


def coarse_scale(torch: Any, x: Any) -> Any:
    """One scale per block (each row of `x`), so the block's largest value lands on 6, the top of the grid."""
    s = x.abs().amax(-1, keepdim=True) / 6
    return e4m3(torch, torch.where(s == 0, torch.ones_like(s), s))


def top_two(torch: Any, gain: Any) -> Any:
    """In every run of four, the two positions with the largest gain."""
    g = gain.reshape(-1, 4)
    return torch.zeros_like(g, dtype=torch.bool).scatter_(1, g.topk(2, dim=1).indices, True).reshape(gain.shape)


def encode(torch: Any, u: Any, scheme: str, p: float = 0.5, block: int = FP4_BLOCK) -> Any:
    """`u` as `scheme` stores it, in blocks of `block` values (16 or 32) along its last dimension, one scale each:
    fp4: every value in 4-bit floats, one scale per block.
    paired-4-8: Blackwell's compact sparsity, the two strongest of every four adjacent pairs (6 masks per 8 values).
    elementwise-2-4: Rubin's sparsity, each quartet keeps its own two largest (36 masks per 8 values).
    vr-sparsequant: the joint encoder on Nebius's slides (Figure 3, Eqs. 1 to 4 of their manuscript): a coarse scale
    s1 and a fine one s2 = p·s1; stream one keeps, per quartet, the two values that lose most on the fine grid, in FP4
    at s1; stream two keeps the two whose remaining error the fine grid removes most, in FP4 at s2. Four FP4 values
    per quartet. Our reading of the slides, not their code; they choose p per layer."""
    shape, dtype = u.shape, u.dtype
    x = u.float().reshape(-1, block)
    s1 = coarse_scale(torch, x)
    q1 = on_fp4(torch, x, s1)
    if scheme == "fp4":
        out = q1
    elif scheme == "elementwise-2-4":
        out = q1 * top_two(torch, x.abs())
    elif scheme == "paired-4-8":
        energy = (x.reshape(-1, 4, 2) ** 2).sum(-1)
        keep = torch.zeros_like(energy, dtype=torch.bool).scatter_(1, energy.topk(2, dim=1).indices, True)
        out = q1 * keep.repeat_interleave(2, dim=1).reshape(x.shape)
    elif scheme == "vr-sparsequant":
        s2 = e4m3(torch, p * s1)
        a1 = q1 * top_two(torch, (x - on_fp4(torch, x, s2)) ** 2 - (x - q1) ** 2)
        r = x - a1
        r2 = on_fp4(torch, r, s2)
        out = a1 + r2 * top_two(torch, r ** 2 - (r - r2) ** 2)
    else:
        raise ValueError(f"Activations must be one of {', '.join(ACTIVATIONS)}.")
    return out.reshape(shape).to(dtype)


def linear_layers(torch: Any, model: Any) -> list[Any]:
    """Every linear layer but the output head, which stays at full precision, as it usually does."""
    return [m for name, m in model.named_modules() if isinstance(m, torch.nn.Linear) and "lm_head" not in name]


def round_weights(torch: Any, model: Any, scheme: str) -> float:
    """Stores every linear layer's weights as `scheme` would, and returns the mean relative error per layer."""
    if scheme not in WEIGHTS:
        raise ValueError(f"Weights must be one of {', '.join(WEIGHTS)}.")
    if scheme == "as-trained":
        return 0.0
    errors = []
    with torch.no_grad():
        for module in linear_layers(torch, model):
            w = module.weight.data.float()
            q = encode(torch, w, "fp4")
            errors.append(float((w - q).norm() / w.norm()))
            module.weight.data = q.to(module.weight.dtype)
    return round(sum(errors) / len(errors), 4) if errors else 0.0


def encode_activations(torch: Any, model: Any, scheme: str, p: float) -> list[Any]:
    """Encodes every linear layer's input at run time, as the format would before the multiply. Returns the hooks."""
    if scheme not in ACTIVATIONS:
        raise ValueError(f"Activations must be one of {', '.join(ACTIVATIONS)}.")
    if scheme == "as-trained":
        return []
    return [m.register_forward_pre_hook(lambda _m, args: (encode(torch, args[0], scheme, p), *args[1:]))
            for m in linear_layers(torch, model)]


def pick_device(torch: Any, device: str) -> str:
    if device == "cpu":
        return "cpu"
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    raise RuntimeError("This machine has no GPU that PyTorch can use (no CUDA, no Apple MPS). Choose the CPU.")


class Engine:
    """The packaged model on one device, decoding a batch a token at a time. Prompts are padded on the left, so every
    row's next token sits in the last column; each row's positions count from its own first real token. With the
    KV cache, each step feeds only the newest token and reuses the keys and values already worked out; without it,
    each step runs the whole sequence again."""

    def __init__(self, package_dir: Path, device: str = "gpu", dtype: str = "float32", kv_cache: str = "full",
                 weights: str = "as-trained", activations: str = "as-trained", p: float = 0.5):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        if dtype not in DTYPES:
            raise ValueError(f"Precision must be one of {', '.join(DTYPES)}.")
        if kv_cache not in KV_POLICIES:
            raise ValueError(f"KV cache must be one of {', '.join(KV_POLICIES)}.")
        self.torch, self.kv_cache = torch, kv_cache
        self.device = pick_device(torch, device)
        if self.device == "cpu" and dtype == "float16":
            raise ValueError("Half precision (float16) is slow or unsupported on the CPU. Choose float32 or bfloat16.")
        self.tokenizer = AutoTokenizer.from_pretrained(package_dir)
        self.tokenizer.padding_side = "left"
        if self.tokenizer.pad_token is None:
            self.tokenizer.pad_token = self.tokenizer.eos_token
        self.model = AutoModelForCausalLM.from_pretrained(package_dir, dtype=torch.float32)
        self.weights = weights
        self.weight_error = round_weights(torch, self.model, weights)  # in float32, before the chosen precision
        self.model = self.model.to(dtype=getattr(torch, dtype), device=self.device)
        self.model.eval()
        self.activations, self.p = activations, p
        self.hooks = encode_activations(torch, self.model, activations, p)
        eos = self.model.generation_config.eos_token_id
        self.stops = {self.tokenizer.eos_token_id, *(eos if isinstance(eos, list) else [eos])} - {None}
        self.dtype = dtype

    def render(self, messages: list[dict[str, str]]) -> str:
        return self.tokenizer.apply_chat_template(messages, add_generation_prompt=True, tokenize=False)

    def sync(self) -> None:
        if self.device == "mps":
            self.torch.mps.synchronize()
        elif self.device == "cuda":
            self.torch.cuda.synchronize()

    def decode(self, batch: list[Request]) -> int:
        torch, tok = self.torch, self.tokenizer
        encoded = [tok(r.prompt, add_special_tokens=False)["input_ids"] for r in batch]
        rows = []
        for r, ids in zip(batch, encoded):
            if len(ids) > MAX_PROMPT_TOKENS:
                r.fail(f"The prompt is {len(ids)} tokens; this endpoint takes at most {MAX_PROMPT_TOKENS}.")
            else:
                rows.append((r, ids))
        if not rows:
            return 0
        width = max(len(ids) for _, ids in rows)
        pad = tok.pad_token_id
        ids = torch.tensor([[pad] * (width - len(i)) + i for _, i in rows], device=self.device)
        mask = torch.tensor([[0] * (width - len(i)) + [1] * len(i) for _, i in rows], device=self.device)
        made: list[list[int]] = [[] for _ in rows]
        sent = [""] * len(rows)
        done = [False] * len(rows)
        total = 0
        with torch.no_grad():
            positions = (mask.cumsum(-1) - 1).clamp(min=0)
            out = self.model(input_ids=ids, attention_mask=mask, position_ids=positions,
                             use_cache=self.kv_cache == "full")
            past = out.past_key_values if self.kv_cache == "full" else None
            for step in range(max(r.max_tokens for r, _ in rows)):
                nxt = out.logits[:, -1].argmax(-1).tolist()
                for i, (r, _) in enumerate(rows):
                    if done[i]:
                        nxt[i] = pad
                        continue
                    if r.cancelled.is_set():
                        done[i] = True
                        nxt[i] = pad
                        continue
                    if nxt[i] in self.stops:
                        done[i] = True
                        r.decoded = tok.decode(made[i], skip_special_tokens=True)
                        r.finish("stop", len(rows[i][1]), len(made[i]))
                        continue
                    made[i].append(nxt[i])
                    total += 1
                    # Decoded again in full and sent as the new end of it: one token may be half a character.
                    text = tok.decode(made[i], skip_special_tokens=True)
                    if not text.endswith("�") and len(text) > len(sent[i]):
                        r.push(text[len(sent[i]):])
                        sent[i] = text
                    if len(made[i]) >= r.max_tokens:
                        done[i] = True
                        r.decoded = text
                        r.finish("length", len(rows[i][1]), len(made[i]))
                if all(done):
                    break
                column = torch.tensor(nxt, device=self.device)[:, None]
                mask = torch.cat([mask, torch.ones_like(column)], 1)
                if past is not None:
                    out = self.model(input_ids=column, attention_mask=mask, past_key_values=past, use_cache=True,
                                     position_ids=mask.sum(-1, keepdim=True) - 1)
                    past = out.past_key_values
                else:
                    ids = torch.cat([ids, column], 1)
                    out = self.model(input_ids=ids, attention_mask=mask, use_cache=False,
                                     position_ids=(mask.cumsum(-1) - 1).clamp(min=0))
        self.sync()
        return total


def collect(request: Request) -> dict[str, Any]:
    """Everything a request received, once its decode has finished: the pieces, the whole text and how it ended."""
    pieces, end = [], {}
    while not request.events.empty():
        kind, value = request.events.get()
        if kind == "text":
            pieces.append(value)
        else:
            end = {"kind": kind, **(value if isinstance(value, dict) else {"message": value})}
    return {"pieces": pieces, "text": "".join(pieces), **end}


# ----- packaging -----

def checks(engine: Engine) -> list[dict[str, Any]]:
    """What must hold before any traffic: each check names what it guards against."""
    _, test = lora_data.dataset()
    emails = [t["email"] for t in test[:8]]
    convo = [{"role": "system", "content": lora_data.SYSTEM}, {"role": "user", "content": emails[0]}]
    out = []
    without = engine.tokenizer.apply_chat_template(convo, add_generation_prompt=False, tokenize=False)
    rendered = engine.render(convo)
    out.append({"name": "Chat template", "ok": rendered.startswith(without) and len(rendered) > len(without)
                and lora_data.SYSTEM in rendered,
                "detail": f"ends the prompt with {rendered[len(without):]!r}, where the model's answer starts",
                "guards": "a template that drops the system prompt, or never hands the turn to the model"})

    def run(prompts: list[str]) -> list[dict[str, Any]]:
        requests = [Request(p, DEFAULT_TOKENS) for p in prompts]
        engine.decode(requests)
        return [{**collect(r), "decoded": r.decoded} for r in requests]

    alone = run([engine.render([convo[0], {"role": "user", "content": emails[0]}])])[0]
    batch = run([engine.render([convo[0], {"role": "user", "content": e}]) for e in emails])
    out.append({"name": "Batched answers match single ones", "ok": batch[0]["text"] == alone["text"],
                "detail": f"the first email's answer, alone and in a batch of {len(emails)}",
                "guards": "padding or position mistakes that change answers only under load"})
    out.append({"name": "Streamed text joins up to the whole answer",
                "ok": len(alone["pieces"]) > 1 and alone["text"] == alone["decoded"],
                "detail": f"{len(alone['pieces'])} streamed pieces joined, against the answer decoded in one go",
                "guards": "lost spaces or broken characters when tokens are sent one at a time"})
    parsed = [lora_data.parse(b["text"]) for b in batch]
    keys = sum(1 for p in parsed if p is not None and sorted(p) == sorted(lora_data.FIELDS))
    out.append({"name": "The output parser reads every answer", "ok": keys == len(batch),
                "detail": f"{keys} of {len(batch)} answers parse into exactly the five fields",
                "guards": "answers the client's parser cannot read (for a coding model, its tool-call parser)"})
    stopped = sum(1 for b in batch if b.get("finish_reason") == "stop" and b["text"].strip().endswith("}"))
    out.append({"name": "Stops at the end of its turn", "ok": stopped == len(batch),
                "detail": f"{stopped} of {len(batch)} ended with the end-of-turn token, right after the JSON",
                "guards": "a missing stop token, so the model runs on until the length limit"})
    return out


def runtime() -> dict[str, str]:
    import peft
    import torch
    import transformers

    return {"python": platform.python_version(), "torch": torch.__version__,
            "transformers": transformers.__version__, "peft": peft.__version__}


def package(job: dict[str, Any]) -> None:
    import shutil

    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer

    import run_lora

    started = time.perf_counter()
    base = run_lora.download(job["model_id"], Path(job["models_dir"]))
    out = Path(job["out_dir"])
    partial = out.with_name(out.name + ".partial")
    shutil.rmtree(partial, ignore_errors=True)
    emit({"type": "progress", "step": "Folding the adapter into the base weights (W + B·A, once)"})
    model = AutoModelForCausalLM.from_pretrained(base, dtype=torch.float32)
    model = PeftModel.from_pretrained(model, job["adapter_dir"]).merge_and_unload()
    tokenizer = AutoTokenizer.from_pretrained(base)
    emit({"type": "progress", "step": "Saving the weights, tokenizer and chat template"})
    model.save_pretrained(partial)
    tokenizer.save_pretrained(partial)
    del model
    emit({"type": "progress", "step": "Pinning every file by its SHA-256"})
    files = {p.name: {"sha256": sha256(p), "bytes": p.stat().st_size} for p in sorted(partial.iterdir()) if p.is_file()}
    for name, f in files.items():
        emit({"type": "file", "name": name, **f})
    emit({"type": "progress", "step": "Checking it on the GPU before any traffic"})
    gpu = torch.cuda.is_available() or torch.backends.mps.is_available()
    engine = Engine(partial, "gpu" if gpu else "cpu")  # checked where it will most likely be served
    found = checks(engine)
    for c in found:
        emit({"type": "check", **c})
    manifest = {"model": job["name"], "base_model": job["model_id"], "adapter": Path(job["adapter_dir"]).name,
                "files": files, "runtime": runtime(), "checks": found, "checked_on": engine.device,
                "created": time.time(), "chat_template_sha256": hashlib.sha256(
                    (tokenizer.chat_template or "").encode()).hexdigest()}
    (partial / "manifest.json").write_text(json.dumps(manifest, indent=1))
    shutil.rmtree(out, ignore_errors=True)
    partial.rename(out)
    emit({"type": "result", "model": job["name"], "files": len(files),
          "bytes": sum(f["bytes"] for f in files.values()), "runtime": manifest["runtime"],
          "ok": all(c["ok"] for c in found), "seconds": round(time.perf_counter() - started, 1)})


def verify(package_dir: Path) -> dict[str, Any]:
    """The manifest, once every pinned file is checked against its SHA-256. A changed file refuses the package."""
    manifest = json.loads((package_dir / "manifest.json").read_text())
    for name, pinned in manifest["files"].items():
        path = package_dir / name
        if not path.is_file() or sha256(path) != pinned["sha256"]:
            raise RuntimeError(f"{name} does not match the package's pin. Package the adapter again.")
    return manifest


def serve(job: dict[str, Any]) -> None:
    package_dir = Path(job["package_dir"])
    emit({"type": "progress", "step": "Checking the package's pins"})
    manifest = verify(package_dir)
    emit({"type": "progress", "step": "Loading the model"})
    engine = Engine(package_dir, job.get("device", "gpu"), job.get("dtype", "float32"), job.get("kv_cache", "full"),
                    job.get("weights", "as-trained"), job.get("activations", "as-trained"), float(job.get("p", 0.5)))
    # The GPU compiles its kernels for each new shape on first use: done here, at a real prompt's length and in a
    # small batch, rather than in a client's first request.
    _, test = lora_data.dataset()
    engine.decode([Request(engine.render([{"role": "system", "content": lora_data.SYSTEM},
                                          {"role": "user", "content": t["email"]}]), 16) for t in test[:2]])
    batcher = Batcher(engine.decode, int(job.get("max_batch", 16)))
    port = int(job["port"])
    server = make_server(port, batcher, manifest["model"], engine.render)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    emit({"type": "ready", "port": port, "model": manifest["model"], "device": engine.device, "dtype": engine.dtype,
          "max_batch": batcher.max_batch, "kv_cache": engine.kv_cache, "weights": engine.weights,
          "weight_error": engine.weight_error, "activations": engine.activations, "p": engine.p})
    sys.stdin.read()  # until the backend closes our stdin, or goes
    server.shutdown()
    batcher.stop()


def main() -> None:
    job = json.loads(sys.stdin.readline() or "{}")
    try:
        {"package": package, "serve": serve}[job.get("action", "serve")](job)
    except Exception as exc:  # the page shows this
        emit({"type": "error", "message": f"{type(exc).__name__}: {exc}"})
        sys.exit(1)


if __name__ == "__main__":
    main()
