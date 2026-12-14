"""Task 8 with Bedrock: a workflow whose steps are fixed in code, around Converse calls.

    gather -> client_update + risk_note (threads, in parallel) -> review -> (feedback) revise -> review ...

Bedrock has no workflow engine in the Converse API (Bedrock Flows is a separate hosted service), so the
orchestration is ordinary Python: a thread pool runs the two independent calls together, and the reviewer is a
Converse call with a forced tool whose schema is tasks.Review, looped through `revise` until it approves or
MAX_REVIEWS.
"""
import json
from concurrent.futures import ThreadPoolExecutor

import _bedrock as b

from shared import checks, engagements, tasks


def main() -> None:
    bedrock = b.Client("bedrock-runtime")

    def write(step: str, prompt: str) -> str:
        checks.step(step)
        return b.reply_text(b.converse_once(bedrock, prompt))

    checks.step("gather")  # plain code: no model needed to fetch a record
    facts = json.dumps(engagements.get_engagement(tasks.WORKFLOW_ENGAGEMENT))
    with ThreadPoolExecutor(max_workers=2) as pool:
        update_job = pool.submit(write, "client_update", f"{tasks.CLIENT_UPDATE}\n\nFacts: {facts}")
        note_job = pool.submit(write, "risk_note", f"{tasks.RISK_NOTE}\n\nFacts: {facts}")
        update, note = update_job.result(), note_job.result()
    for _ in range(tasks.MAX_REVIEWS):
        checks.step("review")
        verdict = b.forced_tool(bedrock, f"{tasks.REVIEW}\n\nFacts: {facts}\n\nUpdate:\n{update}", "review", tasks.Review)
        print(f"    approved={verdict.approved} {verdict.feedback}")
        if verdict.approved:
            break
        update = write("revise", f"{tasks.CLIENT_UPDATE}\n\nFacts: {facts}\n\nDraft:\n{update}\n\nFix this: {verdict.feedback}")
    print(f"\nClient update:\n{update}\n\nInternal note:\n{note}")
    checks.workflow_ok(update, note)


b.require_aws("08_workflow")
b.run("08_workflow", main)
