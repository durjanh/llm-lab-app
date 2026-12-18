"""Compressing chat history: every call to a model resends the conversation, so long chats grow in cost and
eventually stop fitting. This runs nine ways of shrinking what is sent on one scripted conversation and measures,
for each, the tokens sent, how much of each call's start a prompt cache could reuse, and (with real model calls)
which planted facts the model can still answer from what is left.

The algorithms are plain functions over the messages. Rolling and hierarchical summaries are written by the model;
LLMLingua-style pruning scores tokens with a small model on this machine (examples/lora/bench_quant.py). The free
part simulates every turn with estimated sizes for what a model would write; the paid part runs the real thing on
the final turn.
"""
from __future__ import annotations

import json
from typing import Any, Callable, Iterator

from ..core.errors import ApiError, describe
from ..gateways.claude import ClaudeGateway
from ..shared import CACHE_WRITE_MULTIPLIER, DEFAULT_MODEL, PRICES, ensure_answered, text_of
from .history_data import PROBES, SYSTEM, conversation, grade
from ..settings import MODELS
from .quant_bench import QuantBench
from .runs import Run, RunGuard, RunStreamer
from .spend import BUDGET_OUT, SpendTracker

ALGORITHMS: dict[str, dict[str, str]] = {
    "keep-all": {"name": "Keep everything", "how": "Send every message, every time. The baseline."},
    "truncate": {"name": "Drop the oldest", "how": "Drop the oldest messages until the rest fit the budget."},
    "window": {"name": "Sliding window, task pinned", "how": "Keep the first message (the task) and the last few."},
    "budget": {"name": "Token budget, whole turns", "how": "Drop the oldest whole turns (a question with its "
                                                         "answers and tool results) until under budget."},
    "clear-tools": {"name": "Clear old tool results", "how": "Replace all but the latest tool results with a note "
                                                             "that they were cleared; keep every message."},
    "rolling-summary": {"name": "Rolling summary", "how": "The model summarises everything before the last few "
                                                          "messages into one; the summary is redone as it grows."},
    "hierarchical": {"name": "Hierarchical summary", "how": "The model summarises each block of older messages, "
                                                            "then summarises the summaries when they pile up."},
    "retrieval": {"name": "Retrieve what is relevant", "how": "Keep the last few messages and the older ones that "
                                                              "share most words with the question."},
    "prune": {"name": "Prune predictable tokens (LLMLingua)", "how": "A small model drops the most predictable 60% "
                                                                     "of the older messages' tokens."},
}
PAID = {"rolling-summary", "hierarchical"}
RECENT = 6  # messages always kept as they are
BUDGET = 3000  # tokens, for the algorithms that drop to a budget
SUMMARY_EST = 250  # tokens a summary is estimated at in the free simulation
KEEP = 0.4
SUMMARY_TOKENS = 4000  # room for some thinking as well as the summary
ANSWER_TOKENS = 3000
RUN_BUSY = "A run is already going. Wait for it, or cancel it."


def tokens(text: str) -> int:
    """An estimate: about four characters a token for English text."""
    return max(1, (len(text) + 3) // 4)


def size(messages: list[dict[str, Any]]) -> int:
    return sum(tokens(m["content"]) + 4 for m in messages)  # a few tokens a message for its role and wrapping


def _turns(messages: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    groups: dict[int, list[dict[str, Any]]] = {}
    for m in messages:
        groups.setdefault(m["turn"], []).append(m)
    return list(groups.values())


def words(text: str) -> set[str]:
    return {w.strip(".,:;!?()\"'").lower() for w in text.split() if len(w) > 3}


def compress(algorithm: str, messages: list[dict[str, Any]], question: str = "",
             summarise: Callable[[list[dict[str, Any]]], str] | None = None,
             prune: Callable[[list[str]], list[str]] | None = None) -> list[dict[str, Any]]:
    """The messages `algorithm` would send. `summarise` and `prune` do the model's part; without them, placeholders
    of the estimated size stand in, for the free simulation."""
    older, recent = messages[:-RECENT], messages[-RECENT:]
    if algorithm == "keep-all" or not older:
        return list(messages)
    if algorithm == "truncate":
        kept = list(messages)
        while len(kept) > 1 and size(kept) > BUDGET:
            kept.pop(0)
        return kept
    if algorithm == "window":
        return [messages[0], *recent]
    if algorithm == "budget":
        turns = _turns(messages)
        first, rest = turns[0][:1], turns
        while len(rest) > 1 and size(first + [m for t in rest for m in t]) > BUDGET:
            rest = rest[1:]
        kept = [m for t in rest for m in t]
        return kept if kept[0] is messages[0] else first + kept
    if algorithm == "clear-tools":
        tool_idx = [i for i, m in enumerate(messages) if m["role"] == "tool"]
        cleared = set(tool_idx[:-2])
        return [{**m, "content": f"[{m.get('name', 'tool')} result cleared]"} if i in cleared else m
                for i, m in enumerate(messages)]
    if algorithm == "rolling-summary":
        text = summarise(older) if summarise else "x" * SUMMARY_EST * 4
        return [{"role": "user", "content": "Summary of the conversation so far:\n" + text, "turn": 0}, *recent]
    if algorithm == "hierarchical":
        blocks = [older[i:i + 8] for i in range(0, len(older), 8)]
        parts = [summarise(b) if summarise else "x" * SUMMARY_EST * 2 for b in blocks]
        if len(parts) > 4:
            joined = [{"role": "user", "content": p, "turn": 0} for p in parts[:-2]]
            parts = [summarise(joined) if summarise else "x" * SUMMARY_EST * 4, *parts[-2:]]
        return [{"role": "user", "content": "Summaries of earlier parts:\n" + "\n\n".join(parts), "turn": 0},
                *recent]
    if algorithm == "retrieval":
        q = words(question)
        ranked = sorted(range(len(older)), key=lambda i: -len(q & words(older[i]["content"])))[:6]
        return [older[i] for i in sorted(ranked)] + recent
    if algorithm == "prune":
        texts = prune([m["content"] for m in older]) if prune else None
        return [{**m, "content": texts[i] if texts else "x" * int(len(m["content"]) * KEEP)}
                for i, m in enumerate(older)] + recent
    raise ApiError(400, "invalid_request", f"Choose from: {', '.join(ALGORITHMS)}.")


def common_prefix(a: list[dict[str, Any]], b: list[dict[str, Any]]) -> int:
    """Tokens at the start of `b` that are the same as at the start of `a`: what a prompt cache can reuse."""
    n = 0
    for x, y in zip(a, b):
        if (x["role"], x["content"]) != (y["role"], y["content"]):
            break
        n += tokens(x["content"]) + 4
    return n


def simulate(algorithm: str, model: str) -> dict[str, Any]:
    """Every turn of the conversation, compressed by `algorithm`: tokens sent, tokens a prompt cache could reuse
    from the call before, and the input's cost with and without caching. Free: a model's parts are estimated."""
    msgs = conversation()
    price = PRICES.get(model) or PRICES[DEFAULT_MODEL]
    system = tokens(SYSTEM)
    per_turn, previous = [], None
    for turn in range(1, msgs[-1]["turn"] + 1):
        upto = [m for m in msgs if m["turn"] <= turn]
        upto = upto[: max(i for i, m in enumerate(upto) if m["role"] == "user" and m["turn"] == turn) + 1]
        sent = compress(algorithm, upto, upto[-1]["content"])
        total = system + size(sent)
        cached = system + common_prefix(previous, sent) if previous is not None else 0
        previous = sent
        per_turn.append({"turn": turn, "tokens": total, "cached": cached})
    full = sum(t["tokens"] for t in per_turn)
    hit = sum(t["cached"] for t in per_turn)
    cost_plain = full * price["input"] / 1e6
    cost_cached = (hit * price["cache_read"] + (full - hit) * price["input"] * CACHE_WRITE_MULTIPLIER) / 1e6
    return {"id": algorithm, **ALGORITHMS[algorithm], "paid": algorithm in PAID, "per_turn": per_turn,
            "final_tokens": per_turn[-1]["tokens"], "total_tokens": full, "cache_share": round(hit / full, 3),
            "cost_usd": round(cost_plain, 6), "cost_cached_usd": round(cost_cached, 6),
            "estimated": algorithm in PAID or algorithm == "prune"}


def as_messages(sent: list[dict[str, Any]], question: str) -> list[dict[str, Any]]:
    """The compressed history as Messages API turns: tool results shown as text, roles merged so they alternate,
    and the probe questions as the last user message."""
    out: list[dict[str, Any]] = []
    for m in sent:
        role = "assistant" if m["role"] == "assistant" else "user"
        text = f"Tool result ({m.get('name', 'tool')}):\n{m['content']}" if m["role"] == "tool" else m["content"]
        if out and out[-1]["role"] == role:
            out[-1]["content"] += "\n\n" + text
        else:
            out.append({"role": role, "content": text})
    if out and out[0]["role"] == "assistant":
        out.insert(0, {"role": "user", "content": "(earlier conversation)"})
    if out and out[-1]["role"] == "user":
        out[-1]["content"] += "\n\n" + question
    else:
        out.append({"role": "user", "content": question})
    return out


SUMMARY_SYSTEM = ("Summarise this part of a customer-support conversation for the assistant who carries it on. Keep "
                  "every fact the customer gave, exactly: names, order numbers, references, addresses, places, "
                  "days, amounts and preferences, and every change they made to an earlier request. Leave out "
                  "small talk and the detail of long tool results, except facts like those.")
PROBE_SYSTEM = (SYSTEM + " Answer the customer's questions from the conversation as you have it. If it no longer "
                "says, answer \"not in the conversation\". Answer each in a few words.")
ANSWERS = {"type": "object", "properties": {"answers": {"type": "array", "items": {"type": "string"}}},
           "required": ["answers"], "additionalProperties": False}


class HistoryCompression:
    def __init__(self, claude: ClaudeGateway, spend: SpendTracker, bench: QuantBench,
                 streamer: RunStreamer | None = None):
        self.claude, self.spend, self.bench, self.streamer = claude, spend, bench, streamer
        self.guard = RunGuard(RUN_BUSY)  # its own: most of a run is model calls, not work on the GPU

    def info(self, model: str | None = None) -> dict[str, Any]:
        """The conversation, the probes, and every algorithm simulated over every turn (free)."""
        model = model if model in PRICES else DEFAULT_MODEL
        msgs = conversation()
        return {"model": model, "turns": msgs[-1]["turn"], "messages": len(msgs), "tokens": size(msgs),
                "system": SYSTEM, "conversation": msgs, "probes": [p["question"] for p in PROBES],
                "recent": RECENT, "budget": BUDGET, "keep": KEEP,
                "algorithms": [simulate(a, model) for a in ALGORITHMS],
                "prune_ready": self.bench.ready()}

    def _ask(self, model: str, system: str, messages: list[dict[str, Any]], max_tokens: int,
             schema: dict | None = None) -> tuple[str, Any, float]:
        # Low effort: current models think by default, and found live, Haiku spent a whole 800-token summary on
        # thinking and wrote nothing. Every current Claude model, the local model and GPT accept it.
        config: dict[str, Any] = {"effort": "low"}
        if schema:
            config["format"] = {"type": "json_schema", "schema": schema}
        response = self.claude.create(model=model, max_tokens=max_tokens, system=system, messages=messages,
                                      output_config=config)
        spent = self.spend.charge(response, model) or 0.0
        ensure_answered(response)  # a refusal or a cut-off reply is an error, not a history that lost its facts
        text = text_of(response)
        if not text.strip():
            raise RuntimeError("The model sent an empty reply.")
        return text, response, spent

    def probe(self, algorithms: list[str], model: str | None) -> Iterator[str]:
        """For each algorithm, the final turn's real compressed history (summaries written by the model, pruning
        done by the small model), then the five probe questions answered from it, graded by code. Paid."""
        if not algorithms or any(a not in ALGORITHMS for a in algorithms):
            raise ApiError(400, "invalid_request", f"Choose from: {', '.join(ALGORITHMS)}.")
        if model is not None and model not in MODELS:
            raise ApiError(400, "invalid_request", f"Choose one of the lab's models: {', '.join(MODELS)}.")
        model = model or DEFAULT_MODEL
        msgs = conversation()
        questions = "\n".join(f"{i}. {p['question']}" for i, p in enumerate(PROBES, 1))
        ask = ("I have some questions, please answer them all as a JSON list, in order:\n" + questions)

        def work(run: Run) -> None:
            for algorithm in algorithms:
                if run.cancelled.is_set():
                    break
                if self.spend.over_budget:
                    run.publish({"type": "error", "message": BUDGET_OUT})
                    return
                run.publish({"type": "progress", "step": f"{ALGORITHMS[algorithm]['name']}: compressing"})
                cost = 0.0

                def summarise(part: list[dict[str, Any]]) -> str:
                    nonlocal cost
                    # A hierarchical summary makes many calls: each one stops at a cancel or the cap
                    if run.cancelled.is_set():
                        raise RuntimeError("Cancelled.")
                    if self.spend.over_budget:
                        raise RuntimeError(BUDGET_OUT)
                    text, _, spent = self._ask(model, SUMMARY_SYSTEM, as_messages(part, "Summarise the above."),
                                               SUMMARY_TOKENS)
                    cost += spent
                    return text

                try:
                    sent = compress(algorithm, msgs, questions, summarise,
                                    lambda texts: self.bench.prune(texts, KEEP, run))
                    run.publish({"type": "progress", "step": f"{ALGORITHMS[algorithm]['name']}: asking"})
                    text, response, spent = self._ask(model, PROBE_SYSTEM, as_messages(sent, ask), ANSWER_TOKENS,
                                                      ANSWERS)
                    cost += spent
                except Exception as exc:  # a refusal, an API error, or the pruning model missing
                    run.publish({"type": "algorithm-error", "id": algorithm, "message": describe(exc)})
                    continue
                try:
                    answers = [str(a) for a in json.loads(text)["answers"]][: len(PROBES)]
                except (ValueError, KeyError, TypeError):
                    answers = []
                answers += [""] * (len(PROBES) - len(answers))
                usage = getattr(response, "usage", None)
                run.publish({"type": "probed", "id": algorithm, "answers": answers,
                             "correct": [grade(a, p) for a, p in zip(answers, PROBES)],
                             "input_tokens": getattr(usage, "input_tokens", None), "sent_tokens": size(sent),
                             "summary": next((m["content"] for m in sent if m.get("turn") == 0), None),
                             "cost_usd": round(cost, 6)})
            run.publish({"type": "error", "message": "Cancelled."} if run.cancelled.is_set()
                        else {"type": "done", "model": model})  # a cancel during the last one is not "done"

        return self.guard.stream(self.streamer, work)

    def cancel(self) -> dict[str, Any]:
        return self.guard.cancel()
