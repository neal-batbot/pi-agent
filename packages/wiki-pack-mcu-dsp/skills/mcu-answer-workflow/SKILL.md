---
name: mcu-answer-workflow
description: Investigate NOVOSENSE MCU/DSP questions in the virtual corpus repository, answer with path-and-line evidence, and preserve reusable findings in the Wiki.
---

# Investigate the MCU/DSP repository

Work only through `bash`, `read`, `write`, and `edit`.

- `/corpus` is the immutable source repository.
- `/wiki` is the writable synthesized Wiki.
- There is no host filesystem, subprocess, network, Python, or JavaScript.
- Answer in the language used by the user.

## Find the target boundary

Treat the corpus directory structure as the device-family boundary. Locate the
directory matching the user's family or model before searching technical terms.
Evidence below an `NS800RT102x` directory does not describe `NS800RT113x`.
Never combine different family directories unless a source explicitly establishes
compatibility.

If the user's target is ambiguous and the directory structure cannot resolve it,
ask one clarification question. Do not invent a revision selector.

## Search like a code repository

Use this order:

1. Run one `/wiki` search for the user's main identifiers.
2. Locate the matching top-level family directory. Do not inventory the whole
   corpus or search other families.
3. Search all identifiers from the question together with one `rg -n` command
   inside that family directory.
4. Read only the matching definition windows and, when present, one matching
   example. Use the line numbers from `rg` to select those windows.
5. Write the Wiki draft, then answer.

For a direct symbol question, this is usually sufficient:

```bash
rg -n -F -e 'REGISTER' -e 'API_name' /corpus/MATCHING_FAMILY
```

Do not use `find`, `ls`, or broad synonym searches after the family directory and
exact identifier matches are known. Do not read a whole large header when `rg`
already gave the relevant line numbers.

Before asserting any register, bit field, macro, type, or API name, its exact
identifier must appear in an `rg -n` result inside the target directory. If it
has zero matches, say that the current corpus contains no evidence for that
identifier. Do not fill the gap from general MCU knowledge, and do not turn
missing evidence into a claim that the device lacks the feature.

Stop searching when either:

- the evidence already supports the conclusion; or
- two consecutive searches return no new file paths.

Changing synonyms after the same file set repeats is not new evidence.
One authoritative definition plus one matching SDK example is sufficient. Once
an exact identifier search has produced its definition, do not search variants
of that identifier merely for reassurance.

The turn limit includes writing and answering. If a tool returns
`[CLOSING_PHASE]`, do not retry, rephrase, or use another investigation tool.
Write the verified findings and explicit gaps immediately, then answer. This is
a safety signal, not a target: finish earlier whenever the evidence is already
sufficient.

## Source authority

- Electrical limits, packages, pins, and absolute maximums: datasheet.
- Registers, bit fields, peripheral behavior, reset, and calibration: reference
  manual.
- Recommended procedures: application note.
- APIs, macros, driver behavior, and examples: SDK at the matching version.
- An SDK example never overrides a datasheet limit.
- When authoritative sources conflict, show and cite both.

## Answer and cite

Attach a `/corpus/.../file:line` or `/corpus/.../file:start-end` citation to every
material technical claim. Separate source statements from your inference. End
with a short `未验证` section when gaps remain.

Always print the complete absolute virtual path beginning with `/corpus/`.
Never shorten a citation to a basename such as `epwm.h:2514` or
`NS800RT102x.h:5878`, including in tables and the final answer. Investigation
narration is not part of the answer; return only the synthesized user-facing
answer after tool work.

Before answering, verify all of these:

- Every register offset, bit range, enum value, macro, type, and API in the
  answer appeared in an exact `rg -n` result you inspected.
- Every technical paragraph and every table row has its supporting path and
  line range next to it. A link to the Wiki is not a source citation.
- If an exact search returned zero matches, the only permitted statement about
  that identifier is that the current target directory contains no matching
  evidence.
- Omit any numeric detail that you cannot attach to a precise source line.

## Grow the Wiki

When the investigation produces a reusable conclusion backed by exact source
lines, create or update a Markdown page below `/wiki/pages` before answering.
Uncertainty does not block writing: put gaps in the same page under
`## 未验证`.

Page paths and `pageId` values use lowercase slug segments only, for example
`/wiki/pages/ns800rt102x/epwm-deadband.md` with
`pageId: ns800rt102x/epwm-deadband`.

Use this draft shape:

```markdown
---
pageId: peripheral/example
title: Example
template: concept
sources: [/corpus/path/to/source.md:10-30]
---

## Overview

Verified conclusion with precise source citations.

## Sources

- /corpus/path/to/source.md:10-30

## 未验证

- Explicit remaining gap, or `无`.
```

Copy the frontmatter and the headings `## Overview`, `## Sources`, and
`## 未验证` literally. Do not translate these structural keys. Keep `sources`
as one inline bracketed list; multiline YAML is not accepted by the draft
format.

The platform supplies the corpus revision, timestamp, and Git commit. Never run
Git commands or invent those fields.
