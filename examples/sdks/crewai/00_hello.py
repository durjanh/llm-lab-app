"""Task 0, CrewAI: the simplest program. One LLM, one call.

LLM.call is CrewAI's lowest rung: no Agent, Task or Crew, just the provider client the others are built on.
An Agent with a Task would add a role and a loop, which one prompt does not need.
"""
from crew_common import azure_llm

from shared import checks, tasks

reply = azure_llm().call(tasks.HELLO)
print(reply)
checks.hello_ok(reply)
