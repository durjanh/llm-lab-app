"""Task 7 with Bedrock Agents: memory is the `sessionId` on invoke_agent.

Calls with the same sessionId are one conversation: Bedrock keeps the history for the agent's idle session
timeout (idleSessionTTLInSeconds), and a new sessionId starts empty. Long-term memory across sessions is a
separate feature: `memoryConfiguration` on create_agent plus a `memoryId` on invoke_agent; it is left off here, so
the fresh conversation must not know Alex. (Plain Converse would keep a messages list of your own instead.)

Creates its own agent, with the engagement tools as a RETURN_CONTROL action group, and deletes it at the end.
Needs BEDROCK_AGENT_ROLE_ARN.
"""
import uuid

import _bedrock as b

from shared import checks, engagements, tasks


def main() -> None:
    admin, runtime = b.Client("bedrock-agent"), b.Client("bedrock-agent-runtime")
    by_name = {f.__name__: f for f in engagements.READ_TOOLS}
    agent_id, alias_id = b.create_agent(admin, engagements.READ_TOOLS, tasks.SYSTEM)
    try:
        def ask(session: str, text: str) -> str:
            answer = b.agent_chat(runtime, agent_id, alias_id, session, text, lambda name, args: by_name[name](**args))
            print(f"\n[{session[:8]}] {text}\n{answer}")
            return answer

        alex = uuid.uuid4().hex
        ask(alex, tasks.MEMORY_TURNS[0])
        second = ask(alex, tasks.MEMORY_TURNS[1])
        fresh = ask(uuid.uuid4().hex, tasks.MEMORY_FRESH)  # a new sessionId: no history
        checks.memory_ok(second, fresh)
    finally:
        b.delete_agent(admin, agent_id, alias_id)


b.require_aws("07_memory")
b.run("07_memory", main)
