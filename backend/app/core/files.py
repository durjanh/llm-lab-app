"""Writing a file so a reader never sees half of it: a unique temporary file beside it, flushed to disk, then renamed
over it in one step. A unique name (not a fixed `.tmp`) keeps two writers, such as the backend and a tools/ script,
from writing into the same temporary file."""
from __future__ import annotations

import os
import tempfile
from pathlib import Path


def write_atomic(path: Path, text: str | bytes, mode: int | None = None) -> None:
    """Writes text as UTF-8, or bytes as they are. The file is private to this user (as mkstemp makes it) unless a mode
    is given, such as 0o644 for a file other programs read."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with (os.fdopen(fd, "wb") if isinstance(text, bytes) else os.fdopen(fd, "w", encoding="utf-8")) as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        if mode is not None:
            os.chmod(tmp, mode)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
