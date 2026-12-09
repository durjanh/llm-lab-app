# The course directory (`/courses`)

The courses are in `courses.json`. The page reads that file; there is no code to change to add a course.

## Add a course

Add a block to the `courses` list in `courses.json`:

```json
{
  "id": "openai-ai-foundations",
  "title": "AI Foundations",
  "provider": "OpenAI",
  "kind": "company",
  "url": "https://academy.openai.com/public/courses/ai-foundations-dnq5w",
  "level": "beginner",
  "cost": "free",
  "format": "self-paced",
  "topics": ["llms", "prompting"],
  "summary": "For people new to AI: large language models, prompting and evaluation.",
  "lab": [{ "label": "Prompting", "path": "/prompting" }]
}
```

`courses.schema.json` describes every field, and VS Code uses it to complete and check them as you type. In short:

- `id`: unique, lower case with hyphens.
- `kind`: `company`, `university`, `community` (individuals and unofficial guides) or `lab`.
- `level`: `beginner`, `intermediate` or `advanced`.
- `cost`: `free`, `free to audit`, `paid`, `fee not public` or `varies`. Only the first two count as free on the page.
- `url`: the course's own page. A YouTube or GitHub link is marked as such on the page automatically.
- `lab` (optional): lab pages that cover the same ground.

Before adding a course, open its link and take the title from the provider's own page; leave out anything you cannot confirm. When you check the links again, update `checked`, the date the page shows.

## Check it

```sh
cd frontend && npx vitest run src/pages/courses
```

The test fails on a missing or unknown field, a value outside the lists above, a duplicate `id`, a link that is not `https://`, and a `lab` path that is not a page in the lab.
