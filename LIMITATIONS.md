# Known limitations and unresolved work

- No external LLM, source-control, CI, logs, database, API, incident tracker, documentation search, messaging or production integration is connected.
- The decision engine uses transparent keyword rules. It is not semantic, multilingual, calibrated, or adequate for real operational decisions.
- The collection sample app and assertions are executable local code, but they are synthetic. Candidate strategies are sandbox functions, not edits to a user's repository or a production application.
- PRD drafting is a local template driven by captured text; it does not discover existing capabilities or dependencies from company systems.
- Conflict detection in the demo recognizes explicit conflict language and a small set of include/exclude contradictions; it cannot reliably detect nuanced or implicit contradictions.
- The JSON store and browser-selected role are for a single-user demo only. There is no authentication, tenant isolation, encryption, backup strategy, retention policy or concurrent-write protection across multiple server instances.
- Notifications and follow-ups are represented as workflow state, not delivered to people. Ticket updates and pull requests are local drafts, not external actions.

Production use requires identity and access management, durable transactional storage, integration authorization/consent, knowledge provenance/freshness, reliable job orchestration, evaluation with representative data, monitoring, privacy controls, and security review.
