"""Task 9 with the Claude API: the retrieved passages go in as search_result blocks with citations switched on.

Claude then returns each cited span with the passage it came from (search_result_location), which we print. The
system prompt still asks for [HB-n] ids in the text, so the answer reads the same as in the other SDKs.
"""
from _claude import SETTINGS, client, refused, text_of

from shared import checks, handbook, tasks

passages = handbook.search_handbook(tasks.RAG_QUESTION)
blocks = [{"type": "search_result", "source": p["id"], "title": f"[{p['id']}] {p['title']}",
           "content": [{"type": "text", "text": p["text"]}], "citations": {"enabled": True}} for p in passages]
for p in passages:
    print(f"  retrieved {p['id']} ({p['score']}): {p['title']}")

message = client().beta.messages.create(
    **SETTINGS, system=tasks.RAG_SYSTEM,
    messages=[{"role": "user", "content": [*blocks, {"type": "text", "text": tasks.RAG_QUESTION}]}],
)
if not refused(message):
    answer = text_of(message)
    print(answer)
    for b in message.content:
        for c in getattr(b, "citations", None) or []:
            print(f"  citation: {c.source} - {c.cited_text[:60]!r}")
    checks.rag_ok(answer)
