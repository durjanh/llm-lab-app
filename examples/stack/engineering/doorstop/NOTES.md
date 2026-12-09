# Doorstop

Doorstop keeps requirements as one YAML file per item, in documents that live in a version-control folder (MIT
licence, an open-source project led by Jacob Kleinfeld and contributors). Items link to parent items in the document
above. This example uses Doorstop 3.2.

## How it does this task

- `build_tree` makes a fresh temp folder, runs `git init` in it, and creates two documents: `SYS` and `SW` (a child of
  `SYS`). It adds seven coffee machine requirements and four parent links.
- `tree_summary` re-reads the tree from disk, runs Doorstop's own validation, and returns item counts and links.
  `unlinked_items` lists the items of one document with no parent link.
- The check wants 7 items and `SW003` as the only software item with no parent. The count is made from the source
  lists, not from Doorstop. Doorstop's own validation also warns about `SW003`.

## Limits and notes

- Doorstop needs a git working copy and runs git from the current folder, so the example changes into the temp folder
  first and checks the git root before writing anything. (An early version used relative paths and wrote and staged
  files in the lab repository. That is fixed, and the check guards against it.)
- Paths must be absolute. `create_document(path, prefix)` takes the path first.
- Validation passing does not mean every item is linked: a missing parent is only a warning.

Ran on 2026-12-08: PASS, 7 items and 4 links read back, SW003 found as the unlinked software item (about 4 s).
