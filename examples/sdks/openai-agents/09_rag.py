"""Task 9 with the OpenAI Agents SDK: the shared handbook search as a function tool, so the agent decides when to search.

The SDK's FileSearchTool is not used: it searches OpenAI-hosted vector stores, which need an OpenAI account and
uploaded files, and this lab runs on Azure OpenAI with the handbook in code. A function_tool gives the same result.
"""
import asyncio

from _common import model
from agents import Agent, Runner, function_tool
from shared import checks, handbook, tasks

search_handbook = function_tool(handbook.search_handbook)


async def main() -> None:
    agent = Agent(name="handbook", instructions=tasks.RAG_SYSTEM, model=model(), tools=[search_handbook])
    result = await Runner.run(agent, tasks.RAG_QUESTION, max_turns=8)
    for item in result.new_items:
        if item.type == "tool_call_item":
            print(f"  searched: {item.raw_item.arguments}")
    print(result.final_output)
    checks.rag_ok(result.final_output)


asyncio.run(main())
