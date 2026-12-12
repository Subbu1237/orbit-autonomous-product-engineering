# Orbit — Autonomous Product & Engineering Agent

Orbit is a local-first, runnable demonstration of an AI-native product and engineering workflow. It accepts natural-language requests, revisits a provisional classification as evidence arrives, asks context-dependent follow-ups, records decisions, and routes requests through bug investigation or product requirement management.

> **Scope and safety:** This is a self-contained assignment sandbox. Its investigator uses transparent local heuristics and fixtures—not an LLM, repository, real logs, customer database, production API, or external ticket service. It never writes to production or creates a real pull request. The UI and audit record identify those boundaries rather than presenting a simulated integration as real.

## Run locally

Requirements: Node.js 18 or newer. There are no third-party dependencies.

```powershell
npm.cmd start
```

Open [http://localhost:3000](http://localhost:3000). Set `PORT` to use another port. The app persists requests and workflow state in `data/store.json`; that file is created on first run. Set `DATA_DIR` to use a separate data directory for tests. Keep it private and do not put real customer data in this demo. The server binds to loopback only.

Run the unit and isolated API test suites:

```powershell
npm.cmd test
```

## Try the five required scenarios

Use **Try a scenario** on the inbox. Change roles from the profile menu to exercise permissions:

1. **Ambiguous bug:** create the collection dashboard report; inspect its provisional classification and questions. Reply with expected-versus-actual details. Switch to Engineer to compare the local sample application's reproduction with the report; the UI labels this synthetic evidence, not production proof. Propose a fix and run executable sandbox assertions.
2. **Ambiguous requirement:** create the agent productivity request. Add affected users, current workaround, baseline and target as they become known. Switch to Product manager to generate a PRD, review explicit open questions, approve it and create a local ticket draft.
3. **Incorrect initial classification:** create the calling-hours report. It starts as a provisional bug while explicitly asking whether the behavior is intentional. Reply that the approved compliance policy requires it; classification changes to configuration.
4. **Conflicting information:** create the report-export requirement. The demo adds a contradictory stakeholder statement. The request is blocked, earlier statements stay in conversation history, and a Product manager must record a resolution before proceeding.
5. **Failed autonomous resolution:** create the mismatched collection-total report. As Engineer, investigate, propose a sandbox candidate and run actual assertions against the sample calculator. This scenario selects an incomplete candidate; assertions fail, the candidate is rejected, evidence is retained, and the request escalates for human review.

The demo role selector is for evaluation, not authentication. Server routes enforce role checks against submitted demo roles to show the authorization boundary, but a real deployment must use a trusted identity provider and derive roles from verified credentials.

A short failed-resolution walkthrough and its Playwright script are included as session artifacts alongside the source workspace.

## Product and engineering workflows

- **Requirement intake:** question selection uses the request category and missing evidence, not a fixed form. Replies are remembered and classification is recalculated from the complete conversation.
- **Classification:** one explainable local rule engine distinguishes bug, feature, enhancement, configuration, duplicate and undetermined. Confidence is displayed as provisional; the rationale accompanies the result.
- **Bug path:** sandbox investigation records evidence sources, hypotheses and missing evidence. A proposed fix is isolated and cannot be promoted. Test failure is a blocking outcome; success still requires human review.
- **Product path:** generated PRDs preserve confirmed constraints, edge cases, dependencies, numeric baseline/target evidence, open questions, alternatives, acceptance criteria, and decisions. Unverified or unapproved metric evidence is labeled; unresolved questions block approval and ticket drafting.
- **Ownership:** ticket drafts have status and dependency fields. Requesters can validate or reopen a delivered outcome. All decisions and actions have actor and time in the request audit.
- **Memory:** state survives application restarts in a workspace-local JSON file. Historical issue/document search, model training and cross-organization memory are not connected in this demo.
- **Observability and failure handling:** API errors return explicit status and a useful message; unexpected errors are logged server-side. JSON persistence uses a serialized write queue and atomic rename.

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md), [DECISIONS.md](./DECISIONS.md), [EVALUATION.md](./EVALUATION.md), and [LIMITATIONS.md](./LIMITATIONS.md).
