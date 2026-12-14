"""Task 2 with the Gemini SDK: Python functions as tools; automatic function calling runs the tool loop.

Pass the functions in GenerateContentConfig(tools=[...]) and the SDK builds the schemas from the signatures and
docstrings, calls the functions the model asks for, and returns the final answer. Needs GEMINI_API_KEY.
"""
from _gemini import MODEL, client
from google.genai import types

from shared import checks, engagements, tasks

config = types.GenerateContentConfig(system_instruction=tasks.SYSTEM, tools=engagements.READ_TOOLS)
response = client("02_tools").models.generate_content(model=MODEL, contents=tasks.QUESTION, config=config)
print(response.text)
print(f"history entries from automatic function calling: {len(response.automatic_function_calling_history or [])}")
checks.answer_ok("02_tools", response.text)
