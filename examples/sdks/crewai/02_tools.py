"""Task 2: function tools. The shared Python functions become CrewAI tools with @tool; the agent's executor runs the loop."""
from crew_common import as_tool, make_analyst, question_task
from crewai import Crew

from shared import checks, engagements

tools = [as_tool(f) for f in engagements.READ_TOOLS]  # name, docstring and type hints become the schema
analyst = make_analyst(tools=tools)  # crew_common.make_analyst: the delivery analyst every task here uses
answer = question_task(analyst)
result = Crew(agents=[analyst], tasks=[answer]).kickoff()

print(result.raw)
checks.answer_ok("02_tools", result.raw)
