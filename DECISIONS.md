# Decision log

| Decision | Alternatives considered | Rationale |
|---|---|---|
| Local-first Node.js server with built-in modules | Framework plus database; browser-only mockup | Keeps setup reproducible without dependency installation while demonstrating real server-side state, actions and role gates. |
| Explainable deterministic decision engine | Present scripted outputs as autonomous LLM reasoning | Assignment requires trustworthy behavior. Transparent heuristics are honest, runnable without secrets, and can be evaluated; they do not pretend to provide semantic reasoning. |
| Recompute category from the full conversation | Lock the first classification | New evidence can overturn the first guess; all prior user and stakeholder messages remain intact. |
| Human approval gates | Automatically deploy a fix or ticket | No authorized production integration exists. Sandbox validation is distinct from permission to ship. |
| Unknown success measures remain pending | Fill PRD gaps with guessed numbers | Prevents unsupported business assumptions and makes approval gaps visible. |
| Atomic JSON file persistence for the demo | Add a database and migrations | There is no multi-user or concurrent deployment requirement for this seven-day prototype. Production would require transactional storage. |
| Simulated conflict is blocked, not merged | Last-write-wins or silently replace a decision | Explicit conflict resolution preserves stakeholder statements and decisions for audit. |
| Test failure is a terminal review gate for the proposed change | Treat a failed run as retryable success | Prevents a failing change from being presented as resolved; a human can review evidence and revise assumptions. |

## Trade-offs and follow-up

The local classifier and follow-up logic are small, deterministic and inspectable, but keyword-based and English-only. The demo favors safe, explicit boundaries over broad but fictional autonomy. A production model should be evaluated on held-out, permission-scrubbed examples and grounded with versioned organization knowledge; it must not bypass policy gates.
