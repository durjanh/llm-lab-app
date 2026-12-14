"""Task 3: the same question, with the tools coming from the MCP server over stdio.
CrewAI starts the server, lists its tools and adds them to the agent: the agent's `mcps` option."""
from crew_common import make_analyst, question_task
from crewai import Crew
from crewai.mcp import MCPServerStdio, create_static_tool_filter

from shared import checks, config

server = MCPServerStdio(command=config.MCP_COMMAND[0], args=config.MCP_COMMAND[1:],
                        # read tools only: this question needs no writes
                        tool_filter=create_static_tool_filter(allowed_tool_names=["search_engagements", "get_engagement"]))

analyst = make_analyst(tools=[], mcps=[server])  # the same analyst, with the MCP server's tools instead of its own
answer = question_task(analyst)
result = Crew(agents=[analyst], tasks=[answer]).kickoff()

print(result.raw)
checks.answer_ok("03_mcp", result.raw)
