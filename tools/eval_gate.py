"""Runs an eval harness dataset (exported from /eval-harness) on one or more models and exits 1 when the gate fails,
so a change to a prompt or a model can be checked in CI the same way the page checks it.

    python tools/eval_gate.py my-dataset.json --model claude-haiku-5-5 --threshold 0.9
    python tools/eval_gate.py my-dataset.json --model claude-haiku-5-5 --model claude-sonnet-5-5 --budget 1

It uses the backend's own harness, settings (.env) and run store (generated/eval-harness/runs/), so the run shows in
the page's history and can be a later run's baseline. It makes paid model calls, up to --budget dollars.
"""
from __future__ import annotations

import argparse
import json
import sys
import threading
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.app import cli  # noqa: E402
from backend.app.core.errors import ApiError  # noqa: E402
from backend.app.services.eval_harness import MAX_RUN_BUDGET, EvalHarnessService  # noqa: E402
from backend.app.services.spend import SpendTracker  # noqa: E402
from backend.app.settings import MODELS, Settings  # noqa: E402


def build(settings: Settings, budget: float, client: Any = None) -> EvalHarnessService:
    """The harness on the lab's client, its runs kept where the page keeps them."""
    from backend.app.gateways.claude import ClaudeGateway
    from backend.app.shared import DEFAULT_MODEL, make_client

    gateway = ClaudeGateway(client if client is not None else make_client())
    return EvalHarnessService(gateway, SpendTracker(budget), settings.generated_dir / "eval-harness",
                              lambda: list(MODELS), default_model=DEFAULT_MODEL)


def main(argv: list[str] | None = None, client: Any = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("dataset", type=Path, help="a dataset file exported from /eval-harness")
    parser.add_argument("--model", action="append", required=True, help="a model to run; repeat for up to three")
    parser.add_argument("--system", default=None, help="a system prompt (the dataset's own is used otherwise)")
    parser.add_argument("--judge-model", default="", help="the model for judge checks (the first --model otherwise)")
    parser.add_argument("--threshold", type=float, default=0.8, help="the pass rate each model must reach (0 to 1)")
    parser.add_argument("--budget", type=float, default=0.5,
                        help=f"the most this run may spend, in dollars (at most {MAX_RUN_BUDGET:g})")
    parser.add_argument("--baseline", default="", help="a run id to compare with; any regression fails the gate")
    args = parser.parse_args(argv)

    def command() -> int:
        if args.budget > MAX_RUN_BUDGET:
            raise ApiError(400, "invalid_request", f"--budget is at most ${MAX_RUN_BUDGET:.2f} a run.")
        try:
            dataset = json.loads(args.dataset.read_text())
        except OSError as exc:
            raise ApiError(400, "invalid_request", f"{args.dataset} could not be read: {exc.strerror}") from exc
        except ValueError as exc:
            raise ApiError(400, "invalid_request", f"{args.dataset} is not JSON: {exc}") from exc
        if not isinstance(dataset, dict):
            raise ApiError(400, "invalid_request", f"{args.dataset} is not a dataset: export one from /eval-harness.")
        service = build(Settings.from_env(), args.budget, client)
        system = dataset.get("system", "") if args.system is None else args.system
        plan = service.plan({"dataset": dataset, "variants": [{"model": m, "system": system} for m in args.model],
                             "judge_model": args.judge_model or args.model[0], "threshold": args.threshold,
                             "budget_usd": args.budget, "baseline_run_id": args.baseline})

        def show(event: dict[str, Any]) -> None:
            if event["type"] == "case":
                r = event["result"]
                mark = "error" if r["pass"] is None else "pass " if r["pass"] else "FAIL "
                print(f"{mark} {r['variant']:<12} {r['case_id']}" + (f"  ({r['error']})" if r.get("error") else ""))

        record = service.execute(plan, show, threading.Event())
        print()
        for s in record["summary"]:
            g = record["gates"][s["label"]]
            rate = "—" if s["pass_rate"] is None else f"{s['pass_rate']:.0%}"
            print(f"{s['label']} ({s['model']}): {s['passed']}/{s['graded']} passed ({rate}), "
                  f"${s['cost_usd']:.4f}. Gate: {'passed' if g['passed'] else 'failed'}")
            for reason in g["reasons"]:
                print(f"  - {reason}")
        if record["stopped"]:
            print(record["stopped"])
        print(f"Run {record['run_id']}, kept for the page's history.")
        return 0 if all(g["passed"] for g in record["gates"].values()) else 1

    return cli.run(command)


if __name__ == "__main__":
    sys.exit(main())
