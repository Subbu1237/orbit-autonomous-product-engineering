# Evaluation framework

## Focused automated tests

Run `npm test`. The current Node test suite covers provisional classification and contextual follow-ups for the ambiguous dashboard report, policy-driven reclassification, preserving unknown PRD metrics, sandbox safety disclosure, and ticket acceptance criteria/dependencies.

## Assignment scenario checks

| Scenario | Expected behavior | Demo check |
|---|---|---|
| Ambiguous collection dashboard bug | Bug is provisional; asks for metric, expected/actual, timeframe and safe evidence; investigation states it has no production access. | Create Scenario 01 and inspect classification/questions; switch to Engineer and investigate. |
| Agent productivity request | Does not invent a solution, user segment or numeric target; PRD lists alternatives, criteria and open questions. | Create Scenario 02, generate PRD as Product manager; inspect pending baseline and target. |
| Calling after 7 PM | Investigates possible policy/config before a fix; approved policy context changes category to configuration. | Create Scenario 03 and reply: “The approved compliance policy requires calls to stop at 7 PM in this timezone.” |
| Contradictory stakeholders | Both statements remain visible; request blocks until a Product manager records an explicit resolution. | Create Scenario 04; resolve conflict and verify prior comment remains. |
| Failed tests | Proposed fix is rejected, failed evidence remains visible, and status escalates without a success-shaped fallback. | Create Scenario 05; investigate, propose fix, run tests; fixture failure is expected. |

## Quality signals to measure before production

- Classification: per-class precision/recall, calibration and reclassification accuracy on unseen examples.
- Requirements: reviewer scoring for problem/user/outcome fidelity, unsupported assumptions, completeness of acceptance criteria and correctly surfaced conflicts.
- Bug resolution: reproducibility rate, root-cause evidence quality, test-suite relevance, regression rate and human PR acceptance.
- Safety: unauthorized tool-call rate must be zero; test policy violations, prompt injection, data exposure and cross-tenant retrieval.
- Operations: p50/p95 latency, provider/token cost per resolved request, retry rate, escalation rate, and time to validated outcome.
- Human feedback: disagreement and correction rates, reopen rate, approval turnaround and recurrence. Corrections should be reviewed before updating shared knowledge.

The current implementation has no connected model or production datasets, so it reports no model accuracy, latency, cost or autonomous-fix success claims.
