# Gemini (google-genai)
- Package(s) and version: `google-genai` 3.9.0 (Google's own SDK for the Gemini Developer API and Vertex AI)
- Status: Google's current Gemini SDK, active. This folder only has tasks 0 (hello) and 2 (tools); it is the direct Gemini route, next to `google-adk`, which runs ADK on Azure OpenAI.
- Model and sign-in used here: none, **these scripts were not run with a key on this machine** (no `GEMINI_API_KEY`). They use `GEMINI_MODEL` (default `gemini-3.8-flash`, the id the SDK's own docs use; check Google's model list for the current Flash id) and an API key from Google AI Studio (https://aistudio.google.com/apikey, free tier available). Azure OpenAI cannot serve Gemini. Vertex AI is the Azure-like enterprise route: the same SDK with `genai.Client(vertexai=True, project=..., location=...)`, Google Cloud credentials (`gcloud auth application-default login`) and no key, but it needs a Google Cloud project with billing.

## Cheatsheet
| Concept | How in this SDK (short code or API names) |
|---|---|
| Hello / one call | `client.models.generate_content(model=..., contents=prompt)`; `response.text`, `response.usage_metadata` |
| Define a tool | plain functions in `GenerateContentConfig(tools=[fn])`; schema from the signature and docstring |
| Tool loop | automatic function calling: the SDK calls the functions and loops; `automatic_function_calling=AutomaticFunctionCallingConfig(disable=True)` to do it yourself |
| Azure OpenAI with Entra | not applicable: Gemini is Google's own model service |

## Gotchas found while building this
- Not run: without `GEMINI_API_KEY` each script prints `SKIP <task>: set GEMINI_API_KEY ...` and exits 0, like `bedrock-agents`. Only the skip path and building the tool config were checked, so nothing here has talked to Gemini.
- The model id is a guess from the SDK's docs and may be retired or renamed; set `GEMINI_MODEL` to override it.
- `shared/config` imports `azure-identity`, so it is in `requirements.txt` although Gemini does not use it.

## Results
Not run: both tasks print `SKIP` on this machine.
