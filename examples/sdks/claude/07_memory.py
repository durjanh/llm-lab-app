"""Task 7 with the Claude API: there is no server-side session, so memory is the messages list you keep and resend.

Each turn appends the user's message and Claude's reply to `history` and sends all of it. A new conversation is
simply a new, empty list. (On a long history, a cache_control breakpoint on the last message lets the API reuse the
earlier turns from its prompt cache.)
"""
from _claude import SETTINGS, as_tool, client, text_of

from shared import checks, engagements, tasks

tools = [as_tool(f) for f in engagements.READ_TOOLS]


def say(history: list, prompt: str) -> str:
    """Add the user's turn to the history, let Claude answer (running tools), and add its turns too."""
    history.append({"role": "user", "content": prompt})
    runner = client().beta.messages.tool_runner(
        **SETTINGS, system=tasks.SYSTEM,
        tools=tools, messages=history, max_iterations=8,
    )
    for message in runner:  # the runner works on its own copy, so we record each turn ourselves
        history.append({"role": "assistant", "content": message.content})
        if results := runner.generate_tool_call_response():
            history.append(results)
    return text_of(message)


conversation: list = []
for turn in tasks.MEMORY_TURNS:
    print(f"user: {turn}")
    second = say(conversation, turn)
    print(f"claude: {second}\n")
print(f"(the second call sent {len(conversation)} messages: that list is the memory)\n")

print(f"new conversation, user: {tasks.MEMORY_FRESH}")
fresh = say([], tasks.MEMORY_FRESH)
print(f"claude: {fresh}")
checks.memory_ok(second, fresh)
