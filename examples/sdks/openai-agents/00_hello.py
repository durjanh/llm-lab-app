"""Task 0 with the OpenAI Agents SDK: one agent, one Runner.run call, and the token usage from the run's context."""
import asyncio

from _common import model
from agents import Agent, Runner
from shared import checks, tasks


async def main() -> None:
    agent = Agent(name="assistant", instructions="Answer briefly.", model=model())
    result = await Runner.run(agent, tasks.HELLO)
    print(result.final_output)
    usage = result.context_wrapper.usage
    print(f"tokens: in={usage.input_tokens} out={usage.output_tokens} requests={usage.requests}")
    checks.hello_ok(result.final_output)


asyncio.run(main())
