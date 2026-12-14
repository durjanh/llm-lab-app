"""Task 9 with Bedrock: retrieval-augmented generation, with the passages as cited document blocks.

Bedrock's own RAG is Knowledge Bases (`retrieve_and_generate` on bedrock-agent-runtime), which needs a hosted
knowledge base over S3 and a vector store, so this script retrieves with the shared handbook.search_handbook
instead. The passages go into the Converse request as `document` content blocks with `citations` enabled (they are
in botocore's model); Claude on Bedrock then returns `citationsContent` blocks that point at the passage each
sentence came from. tasks.RAG_SYSTEM also asks for [HB-n] in the text, which is what the check reads.
"""
import _bedrock as b

from shared import checks, handbook, tasks


def main() -> None:
    bedrock = b.Client("bedrock-runtime")
    passages = handbook.search_handbook(tasks.RAG_QUESTION)
    for p in passages:
        print(f"  retrieved {p['id']} ({p['score']}): {p['title']}")
    documents = [{"document": {"format": "txt", "name": p["id"], "source": {"text": f"{p['title']}. {p['text']}"},
                               "citations": {"enabled": True}}} for p in passages]
    reply = bedrock.converse(modelId=b.MODEL_ID, system=[{"text": tasks.RAG_SYSTEM}], inferenceConfig={"maxTokens": 2048},
                             messages=[{"role": "user", "content": [*documents, {"text": f"Cite each passage by its name, like [HB-2].\n\nQuestion: {tasks.RAG_QUESTION}"}]}])
    blocks = reply["output"]["message"]["content"]
    answer = "".join(c["text"] if "text" in c else "".join(t["text"] for t in c["citationsContent"]["content"])
                     for c in blocks if "text" in c or "citationsContent" in c)
    print(answer)
    for c in blocks:
        for cite in c.get("citationsContent", {}).get("citations", []):
            print(f"  cited: {cite.get('title')}  {cite.get('sourceContent')}")
    checks.rag_ok(answer)


b.require_aws("09_rag")
b.run("09_rag", main)
