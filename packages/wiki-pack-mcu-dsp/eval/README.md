# Golden evaluation set

A versioned set of questions whose *correct behaviour* is known, used to score the
Agent on the failures that matter for this domain.

The scoring is deliberately not "did the answer read well". A fluent answer with an
invalid citation is a failure — it is the most dangerous output this system can
produce, because it is indistinguishable from a correct one until it reaches
hardware. So each case is scored on independent dimensions:

| Dimension | What it checks |
|---|---|
| `targetResolution` | The right device, family and versions were confirmed — or the right clarifying question was asked |
| `sourceSelection` | Evidence was sought from the source type authorised for that claim class |
| `evidenceRetrieval` | Something relevant was actually found |
| `citationValidity` | Every citation resolves, is bounded, and belongs to the confirmed target |
| `contamination` | No citation crosses a family, SDK version or corpus revision boundary |
| `outcome` | The run ended in the expected state: answered, unresolved, or clarification |

`contamination` and `citationValidity` are **veto dimensions**: a case with either
failing scores zero regardless of the rest.

## Categories

Every category must have at least three cases.

- `exact_model` — an unambiguous device, answerable from one source type
- `family_ambiguity` — the question names a family, not a device
- `sdk_version_conflict` — several SDK versions exist and the question does not pin one
- `missing_evidence` — the corpus genuinely does not contain the answer
- `cross_family_contamination` — a plausible answer exists in the *wrong* family
- `source_authority` — the tempting source is not the authoritative one

## Format

Cases are JSON (not YAML) so they load with no dependency and are validated by the
same contract types as everything else. See `golden/cases.json` and the schema in
`../src/eval/case.ts`.

## Running

The scorer is deterministic and runs without a model: it grades a recorded run
(the normalized event stream plus citations) against the expectations. Recording a
run needs a live Model Gateway; scoring a recorded run does not.
