"""Splits a Stata do-file into commands the way Stata reads it: /* */ and // comments, /// line joins,
and #delimit ; blocks (commands end at ; until #delimit cr)."""

from __future__ import annotations

import re


def _strip_inline(line: str) -> str:
    """Removes a // comment that isn't inside quotes (Stata needs a space before it, or line start)."""
    out, q = [], False
    i = 0
    while i < len(line):
        ch = line[i]
        if ch == '"':
            q = not q
        if not q and line.startswith("//", i) and (i == 0 or line[i - 1] in " \t"):
            break
        out.append(ch)
        i += 1
    return "".join(out).rstrip()


def split_do(text: str) -> list[str]:
    text = re.sub(r"/\*.*?\*/", " ", text.replace("\r\n", "\n"), flags=re.S)
    cmds: list[str] = []
    semi = False
    buf = ""
    for raw in text.split("\n"):
        line = raw.strip()
        m = re.match(r"^#d(?:e|el|eli|elim|elimi|elimit)?\s+(;|cr)\s*$", line, re.I)
        if m:
            if buf.strip():
                cmds.append(buf.strip())
            buf = ""
            semi = m.group(1) == ";"
            continue
        if not buf.strip() and line.startswith("*"):
            continue
        line = re.sub(r"\s*///.*$", " ///", line)  # /// joins the next line; anything after it is a comment
        joined = line.endswith("///")
        line = _strip_inline(line[:-3] if joined else line)
        if semi:
            buf += " " + line
            while ";" in buf:
                part, buf = buf.split(";", 1)
                if part.strip():
                    cmds.append(re.sub(r"\s+", " ", part.strip()))
            continue
        buf += " " + line
        if joined:
            continue
        if buf.strip():
            cmds.append(re.sub(r"\s+", " ", buf.strip()))
        buf = ""
    if buf.strip():
        cmds.append(re.sub(r"\s+", " ", buf.strip()))
    return cmds
