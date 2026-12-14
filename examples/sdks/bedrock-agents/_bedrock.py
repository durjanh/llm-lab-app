"""What every Bedrock example shares: the AWS check, the dry run, tool schemas, and the Converse tool loop.

There is no AWS account on the lab machine, so each script first checks for credentials and prints
`SKIP <task>: ...` and exits 0 when there are none. `--dry-run` builds the first request with throwaway
credentials, checks it against botocore's own model of the API (no network) and stops.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import boto3  # noqa: E402
from botocore.validate import validate_parameters  # noqa: E402
from pydantic import TypeAdapter  # noqa: E402

from shared import config  # noqa: E402,F401  (loads the lab's .env, in case AWS_PROFILE is set there)

REGION = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "us-east-1"
MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "us.anthropic.claude-haiku-4-5-20251001-v1:0")  # an inference profile you have access to
DRY_RUN = "--dry-run" in sys.argv


class DryRunStop(Exception):
    """Raised after a dry run has validated a request."""


def require_aws(task: str) -> None:
    """Exit 0 with a SKIP line when there is no AWS account to call (unless this is a dry run)."""
    if DRY_RUN:
        return
    profile, key = os.environ.get("AWS_PROFILE"), os.environ.get("AWS_ACCESS_KEY_ID")
    if not (profile or key) or boto3.Session(profile_name=profile if not key else None).get_credentials() is None:
        print(f"SKIP {task}: needs an AWS account with Bedrock model access (set AWS_PROFILE and AWS_REGION)")
        sys.exit(0)


class Client:
    """A boto3 client; in a dry run every call is validated against the service model and then stops the script."""

    def __init__(self, service: str):
        extra = {"aws_access_key_id": "dry", "aws_secret_access_key": "dry"} if DRY_RUN else {}
        self.client = boto3.client(service, region_name=REGION, **extra)

    def __getattr__(self, operation: str):
        call = getattr(self.client, operation)
        if not DRY_RUN:
            return call

        def dry(**params):
            check(self.client, operation, params)
            raise DryRunStop(operation)
        return dry


def check(client, operation: str, params: dict) -> None:
    """Validate request parameters against the API model, as boto3 does just before it sends them."""
    name = "".join(part.title() for part in operation.split("_"))
    validate_parameters(params, client.meta.service_model.operation_model(name).input_shape)
    print(f"DRYRUN {client.meta.service_model.service_name}.{operation}: request is valid")


def run(task: str, main) -> None:
    """Call main(); in a dry run, a validated first request ends the script cleanly."""
    try:
        main()
    except (DryRunStop, BaseExceptionGroup) as stop:  # async code (the MCP client) wraps it in an exception group
        if isinstance(stop, BaseExceptionGroup) and not stop.subgroup(DryRunStop):
            raise
        print(f"DRYRUN {task}: built and validated its first request, no network used")


def tool_schema(fn) -> dict:
    """JSON schema of a Python function's arguments, from its type hints."""
    return TypeAdapter(fn).json_schema()


def tool_spec(fn) -> dict:
    """A shared Python function as a Converse toolSpec; the description is the docstring before `Args:`."""
    return {"toolSpec": {"name": fn.__name__, "description": fn.__doc__.split("Args:")[0].strip(),
                         "inputSchema": {"json": tool_schema(fn)}}}


class ToolRefused(Exception):
    """Raised by a run_tool function to refuse a call: the message goes back to the model as an error toolResult."""


def tool_result_content(result) -> dict:
    """A tool's result as a toolResult content block: text stays text, a dict is `json`; Converse rejects a bare list."""
    if isinstance(result, str):
        return {"text": result}
    return {"json": result if isinstance(result, dict) else {"result": result}}


def converse_once(bedrock: Client, prompt: str, system: str | None = None, **extra) -> dict:
    """One Converse call with a single user message; returns the whole reply (output, stopReason, usage)."""
    return bedrock.converse(modelId=MODEL_ID, messages=[{"role": "user", "content": [{"text": prompt}]}],
                            inferenceConfig={"maxTokens": 2048}, **({"system": [{"text": system}]} if system else {}), **extra)


def reply_text(reply: dict) -> str:
    """The text blocks of a Converse reply, joined."""
    return "".join(block.get("text", "") for block in reply["output"]["message"]["content"])


def forced_tool(bedrock: Client, prompt: str, name: str, model, system: str | None = None):
    """A typed answer: Converse with a forced tool whose input schema is a pydantic model, validated on the way back."""
    tool = {"toolSpec": {"name": name, "description": (model.__doc__ or name).strip(), "inputSchema": {"json": model.model_json_schema()}}}
    reply = converse_once(bedrock, prompt, system, toolConfig={"tools": [tool], "toolChoice": {"tool": {"name": name}}})
    return model.model_validate(next(c["toolUse"]["input"] for c in reply["output"]["message"]["content"] if "toolUse" in c))


def converse_loop(bedrock: Client, system: str, prompt: str, tools: list[dict], run_tool, max_steps: int = 20,
                  on_answer=None) -> str:
    """Converse with tool use: call the model, run each tool it asks for with run_tool(name, input), repeat.

    run_tool may raise ToolRefused (the call goes back as a toolResult with status "error"). on_answer(text), if
    given, is a stop hook: it may return a note, which is sent back as a new user message so the model carries on."""
    messages = [{"role": "user", "content": [{"text": prompt}]}]
    for _ in range(max_steps):
        extra = {"toolConfig": {"tools": tools}} if tools else {}  # Bedrock rejects an empty tool list
        reply = bedrock.converse(modelId=MODEL_ID, system=[{"text": system}], messages=messages,
                                 inferenceConfig={"maxTokens": 2048}, **extra)
        message = reply["output"]["message"]
        messages.append(message)
        if reply["stopReason"] != "tool_use":
            text = reply_text(reply)
            note = on_answer(text) if on_answer else None
            if not note:
                return text
            messages.append({"role": "user", "content": [{"text": note}]})
            continue
        results = []
        for block in message["content"]:
            if "toolUse" in block:
                use = block["toolUse"]
                try:
                    result = {"content": [tool_result_content(run_tool(use["name"], use["input"]))]}
                except ToolRefused as refusal:
                    result = {"content": [{"text": str(refusal)}], "status": "error"}
                results.append({"toolResult": {"toolUseId": use["toolUseId"], **result}})
        messages.append({"role": "user", "content": results})
    return "Step limit reached."


class StreamingClient:
    """Wraps a client so converse() uses converse_stream and rebuilds the ordinary reply, so converse_loop can stream.

    on_text(text) gets each contentBlockDelta text piece; on_tool(name, id) gets each toolUse block as it starts."""

    def __init__(self, bedrock: Client, on_text=None, on_tool=None):
        self.bedrock, self.on_text, self.on_tool = bedrock, on_text, on_tool

    def converse(self, **request) -> dict:
        blocks: dict[int, dict] = {}
        stop, usage = None, {}
        for event in self.bedrock.converse_stream(**request)["stream"]:
            if "contentBlockStart" in event:
                use = event["contentBlockStart"]["start"].get("toolUse")
                if use:
                    blocks[event["contentBlockStart"]["contentBlockIndex"]] = {"toolUse": {**use, "input": ""}}
                    if self.on_tool:
                        self.on_tool(use["name"], use["toolUseId"])
            elif "contentBlockDelta" in event:
                index, delta = event["contentBlockDelta"]["contentBlockIndex"], event["contentBlockDelta"]["delta"]
                if "text" in delta:
                    blocks.setdefault(index, {"text": ""})["text"] += delta["text"]
                    if self.on_text:
                        self.on_text(delta["text"])
                elif "toolUse" in delta:
                    blocks[index]["toolUse"]["input"] += delta["toolUse"]["input"]  # the arguments arrive as JSON text pieces
            elif "messageStop" in event:
                stop = event["messageStop"]["stopReason"]
            elif "metadata" in event:
                usage = event["metadata"]["usage"]
        content = [{"toolUse": {**b["toolUse"], "input": json.loads(b["toolUse"]["input"] or "{}")}} if "toolUse" in b else b
                   for _, b in sorted(blocks.items())]
        return {"output": {"message": {"role": "assistant", "content": content}}, "stopReason": stop, "usage": usage}


def local_tools(functions):
    """(toolSpecs, runner) for shared Python functions."""
    by_name = {f.__name__: f for f in functions}
    return [tool_spec(f) for f in functions], lambda name, args: by_name[name](**args)


# --- Bedrock Agents (task 4): an agent whose tools are an action group that returns control to the caller ---

def action_group_functions(functions) -> list[dict]:
    """The shared functions as a Bedrock Agents functionSchema (names, descriptions and typed parameters)."""
    types = {"string": "string", "integer": "integer", "number": "number", "boolean": "boolean", "array": "array"}
    out = []
    for fn in functions:
        schema = tool_schema(fn)
        params = {name: {"type": types.get(p.get("type", "string"), "string"), "required": name in schema.get("required", []),
                         "description": p.get("description") or p.get("title", name)}
                  for name, p in schema["properties"].items()}
        out.append({"name": fn.__name__, "description": fn.__doc__.split("Args:")[0].strip(), "parameters": params})
    return out


def create_agent(admin: Client, functions, instruction: str) -> tuple[str, str]:
    """Create, prepare and alias a Bedrock agent whose action group is RETURN_CONTROL; returns (agent_id, alias_id).

    Needs BEDROCK_AGENT_ROLE_ARN: an IAM role Bedrock can assume to invoke the model."""
    import time
    role = os.environ.get("BEDROCK_AGENT_ROLE_ARN", "arn:aws:iam::000000000000:role/BedrockAgentRole")
    agent_id = admin.create_agent(agentName="sdks-engagements", foundationModel=MODEL_ID, instruction=instruction,
                                  agentResourceRoleArn=role, idleSessionTTLInSeconds=600)["agent"]["agentId"]

    def wait_for(status: str) -> None:
        while admin.get_agent(agentId=agent_id)["agent"]["agentStatus"] != status:
            time.sleep(2)

    wait_for("NOT_PREPARED")
    admin.create_agent_action_group(agentId=agent_id, agentVersion="DRAFT", actionGroupName="engagement_tools",
                                    actionGroupExecutor={"customControl": "RETURN_CONTROL"},  # no Lambda: the caller runs the tools
                                    functionSchema={"functions": action_group_functions(functions)})
    admin.prepare_agent(agentId=agent_id)
    wait_for("PREPARED")
    alias = admin.create_agent_alias(agentId=agent_id, agentAliasName="live")["agentAlias"]["agentAliasId"]
    return agent_id, alias


def agent_chat(runtime: Client, agent_id: str, alias_id: str, session_id: str, text: str, run_tool) -> str:
    """One user turn with a Bedrock agent in a session: run each return of control with run_tool, until it answers."""
    request, answer = {"inputText": text}, ""
    while True:
        answer, calls = invoke(runtime, agent_id, alias_id, session_id, **request)
        if not calls:
            return answer
        results = [control_result(c, run_tool(c["function"], {p["name"]: p["value"] for p in c["parameters"]})) for c in calls]
        request = {"sessionState": {"invocationId": calls[0]["invocation_id"], "returnControlInvocationResults": results}}


def delete_agent(admin: Client, agent_id: str, alias_id: str) -> None:
    admin.delete_agent_alias(agentId=agent_id, agentAliasId=alias_id)
    admin.delete_agent(agentId=agent_id, skipResourceInUseCheck=True)


def invoke(runtime: Client, agent_id: str, alias_id: str, session_id: str, **request) -> tuple[str, list[dict]]:
    """One invoke_agent call: returns the agent's text and any return-of-control requests (each a function call)."""
    stream = runtime.invoke_agent(agentId=agent_id, agentAliasId=alias_id, sessionId=session_id, **request)["completion"]
    text, calls, invocation_id = "", [], None
    for event in stream:
        if "chunk" in event:
            text += event["chunk"]["bytes"].decode()
        if "returnControl" in event:
            invocation_id = event["returnControl"]["invocationId"]
            calls += [{"invocation_id": invocation_id, **i["functionInvocationInput"]}
                      for i in event["returnControl"]["invocationInputs"] if "functionInvocationInput" in i]
    return text, calls


def control_result(call: dict, result: dict) -> dict:
    """A function's result in the shape invoke_agent's sessionState.returnControlInvocationResults expects."""
    return {"functionResult": {"actionGroup": call["actionGroup"], "function": call["function"],
                               "responseBody": {"TEXT": {"body": json.dumps(result)}}}}


if __name__ == "__main__" and "--self-test" in sys.argv:  # builds every Bedrock Agents request offline and validates it
    from shared import engagements
    DRY_RUN_CLIENTS = {s: boto3.client(s, region_name=REGION, aws_access_key_id="dry", aws_secret_access_key="dry")
                       for s in ("bedrock-agent", "bedrock-agent-runtime", "bedrock-runtime")}
    agent, runtime = DRY_RUN_CLIENTS["bedrock-agent"], DRY_RUN_CLIENTS["bedrock-agent-runtime"]
    check(agent, "create_agent", dict(agentName="sdks-engagements", foundationModel=MODEL_ID, instruction="x" * 50,
                                      agentResourceRoleArn="arn:aws:iam::000000000000:role/r", idleSessionTTLInSeconds=600))
    check(agent, "create_agent_action_group", dict(agentId="ABCDEFGHIJ", agentVersion="DRAFT", actionGroupName="engagement_tools",
                                                   actionGroupExecutor={"customControl": "RETURN_CONTROL"},
                                                   functionSchema={"functions": action_group_functions(engagements.ALL_TOOLS)}))
    check(agent, "prepare_agent", dict(agentId="ABCDEFGHIJ"))
    check(agent, "create_agent_alias", dict(agentId="ABCDEFGHIJ", agentAliasName="live"))
    check(runtime, "invoke_agent", dict(agentId="ABCDEFGHIJ", agentAliasId="ABCDEFGHIJ", sessionId="sdk-session", inputText="hi", enableTrace=True))
    call = {"invocation_id": "i", "actionGroup": "engagement_tools", "function": "log_risk"}
    check(runtime, "invoke_agent", dict(agentId="ABCDEFGHIJ", agentAliasId="ABCDEFGHIJ", sessionId="sdk-session", sessionState={
        "invocationId": "i", "returnControlInvocationResults": [control_result(call, {"logged": {}})]}))
    check(agent, "delete_agent", dict(agentId="ABCDEFGHIJ", skipResourceInUseCheck=True))
    print("SELFTEST ok: every Bedrock Agents request validates against the API model")
    # Converse path, with a fake client: the harness refuses a high-severity write, the stop hook sends an answer back
    # once, and a streamed reply is rebuilt; every request the loops build is validated against the API model.
    import copy
    from shared import harness, tasks
    runtime_model = DRY_RUN_CLIENTS["bedrock-runtime"]

    class FakeBedrock:
        def __init__(self, replies):
            self.replies, self.requests = list(replies), []

        def converse(self, **request):
            self.requests.append(copy.deepcopy(request))
            check(runtime_model, "converse", request)
            return self.replies.pop(0)

        def converse_stream(self, **request):
            check(runtime_model, "converse_stream", request)
            return {"stream": iter(self.replies.pop(0))}

    def use(name, args):
        return {"output": {"message": {"role": "assistant", "content": [{"toolUse": {"toolUseId": "t1", "name": name, "input": args}}]}},
                "stopReason": "tool_use", "usage": {}}

    def said(text):
        return {"output": {"message": {"role": "assistant", "content": [{"text": text}]}}, "stopReason": "end_turn", "usage": {}}

    def run(name, args):
        allowed, reason = harness.gate(name, args)
        if not allowed:
            raise ToolRefused(reason)
        return harness.trim(engagements.log_risk(**args))

    notes = []
    fake = FakeBedrock([use("log_risk", {"engagement_id": "ENG-101", "title": "t", "severity": "high", "owner": "Tom Hughes"}),
                        said("Done, 99% used."), said("Done.")])
    answer = converse_loop(fake, "s", "p", [tool_spec(engagements.log_risk)], run,
                           on_answer=lambda text: notes.append(text) or (harness.stop_note(harness.unsupported(text)) if len(notes) == 1 else None))
    refusal = fake.requests[1]["messages"][-1]["content"][0]["toolResult"]
    assert refusal["status"] == "error" and "no one is present" in refusal["content"][0]["text"], refusal
    assert not engagements.WRITES, "a refused call must not run"
    assert "Before you finish" in fake.requests[2]["messages"][-1]["content"][0]["text"] and answer == "Done."
    streamed = StreamingClient(FakeBedrock([[
        {"contentBlockStart": {"contentBlockIndex": 0, "start": {"toolUse": {"toolUseId": "t", "name": "get_engagement"}}}},
        {"contentBlockDelta": {"contentBlockIndex": 0, "delta": {"toolUse": {"input": '{"engagement_id": '}}}},
        {"contentBlockDelta": {"contentBlockIndex": 0, "delta": {"toolUse": {"input": '"ENG-101"}'}}}},
        {"messageStop": {"stopReason": "tool_use"}}, {"metadata": {"usage": {"inputTokens": 1, "outputTokens": 2, "totalTokens": 3}}}]]))
    rebuilt = streamed.converse(modelId=MODEL_ID, messages=[{"role": "user", "content": [{"text": "x"}]}])
    assert rebuilt["output"]["message"]["content"][0]["toolUse"]["input"] == {"engagement_id": "ENG-101"} and rebuilt["stopReason"] == "tool_use"
    check(runtime_model, "converse", dict(modelId=MODEL_ID, messages=[{"role": "user", "content": [
        {"document": {"format": "txt", "name": "HB-3", "source": {"text": "x"}, "citations": {"enabled": True}}}, {"text": "q"}]}]))
    forced = FakeBedrock([{"output": {"message": {"role": "assistant", "content": [{"toolUse": {"toolUseId": "r", "name": "review", "input": {"approved": True, "feedback": ""}}}]}},
                           "stopReason": "tool_use", "usage": {}}])
    assert forced_tool(forced, "p", "review", tasks.Review).approved
    print("SELFTEST ok: the Converse loop, harness refusal, stop hook, stream rebuild, citations and forced tool work offline")
