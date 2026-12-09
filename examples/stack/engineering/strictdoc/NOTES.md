# StrictDoc

StrictDoc is a requirements and documentation tool that keeps documents as plain text (`.sdoc`) and exports them to
HTML, RST, ReqIF, JSON and more (Apache 2.0, by Stanislav Pankevich and contributors). This example uses 0.33.0.

## How it does this task

- The example writes seven coffee machine requirements to an `.sdoc` file, with four `Parent` relations.
- It parses the file with `strictdoc.formats.sdoc.reader.SDReader` and reads each node's UID, statement and
  relations. It also runs `strictdoc export --formats=json` and counts the requirement nodes in that output: a second
  route to the same number, 7.
- Tools count requirements by UID prefix and list those with no parent. The check wants 4 `SW` requirements and
  `SW-003` as the one with no parent.

## Limits and notes

- The Python parser is internal, not a documented API. It moved from `strictdoc.backend` to `strictdoc.formats`, and
  the old path prints a deprecation warning. Expect it to change.
- In `.sdoc` the `RELATIONS` block must come after `STATEMENT`, or the file does not parse.
- The package pulls in a lot (a web server, plotting, rdf tools), so the venv is large.
- StrictDoc also exports ReqIF, so it could feed the `reqif` example's file format; not done here.

Ran on 2026-12-08: PASS, 7 requirements and 4 Parent links parsed, export found 7, SW-003 found as the orphan (about 3 s).
