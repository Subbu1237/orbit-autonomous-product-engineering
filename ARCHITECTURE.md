# Architecture and design

## Components

- `server.js`: Node.js HTTP server, static-file delivery, JSON API, input validation, role checks, workflow transitions, audit events and durable persistence.
- `src/engine.js`: deterministic local decision support. Classification, contextual missing-information prompts, sandbox investigation record and PRD/ticket draft builders are isolated and unit tested.
- `sandbox/collection.js`: executable sample calculator, synthetic reproduction fixture and candidate validation assertions. The incomplete candidate fails real assertions; no user or production source is modified.
- `public/`: no-build browser UI. The UI reads persisted state and calls the API; it does not own authoritative workflow state.
- `data/store.json`: local persistent store, created at first start. Writes are serialized and use a temporary file followed by rename.

## Request lifecycle

1. Intake stores the request and immediately classifies it with an explanation.
2. The engine selects questions from request type and evidence already present in all messages.
3. New stakeholder information is appended, never substituted; classification, decision history and missing questions are recomputed. New information archives and invalidates any active PRD approval.
4. Bug requests can enter a sandbox-only investigation, propose an isolated change and run fixtures. Passing tests still stops at human review; failure rejects the change and raises escalation evidence.
5. Feature/enhancement requests can produce a PRD draft with captured requirements, alternatives, success measures, acceptance criteria and open questions. Numeric baseline and target evidence is retained with its unverified/unapproved status; unresolved questions block approval. Product-manager approval gates ticket drafting.
6. Stakeholder conflict sets a blocked status. Only a product-manager role can record a resolution; the original statements remain in the conversation and audit.
7. Tickets can move through open/in-progress/blocked/done. The requester can confirm or reopen the outcome.

## Trust boundaries and authorization

The API validates roles for sensitive workflow operations and binds to `127.0.0.1`. **The role is supplied by the demo browser and is not an authenticated identity**; a production system must derive it from a trusted identity/session, scope records by tenant, and enforce authorization in the integration service. No endpoint integrates with real production systems. Investigation and test runs use explicitly synthetic fixtures.

## Production evolution

Replace the local rule engine with a model/provider adapter that emits schema-validated proposals and tool intents. Keep deterministic policy gates outside the model. Add retrieval over versioned, permission-filtered knowledge with source citations and freshness metadata. Integrations should use short-lived, least-privilege credentials and read-only defaults; code changes should run in isolated worktrees and CI, then create a draft PR for human review. Use a transactional database, durable job queue, authenticated audit log, secret manager, rate limits and tenant-aware retention controls before multi-user deployment.

## Failure handling

Malformed input receives a 4xx response. Persistence failures surface as server errors and do not report success. A test failure records the cases and stops the proposed change; it never falls through to a successful state. The local store is suitable for a single-user demonstration, not concurrent multi-instance deployment.
