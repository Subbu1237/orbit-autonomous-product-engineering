const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { URL } = require("node:url");
const { classify, nextQuestion, makeInvestigation, makePrd, makeTicket } = require("./src/engine");
const { runCandidateTests } = require("./sandbox/collection");

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"));
const STORE = path.join(DATA_DIR, "store.json");
const PUBLIC_DIR = path.join(ROOT, "public");
const ROLES = ["requester", "product_manager", "engineer", "admin"];
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };

let state;
let writeQueue = Promise.resolve();
let apiQueue = Promise.resolve();

function now() { return new Date().toISOString(); }
function id(prefix) { return `${prefix}-${crypto.randomUUID().slice(0, 8)}`; }

function audit(request, actor, action, detail) {
  const entry = { id: id("evt"), actor, action, detail, at: now() };
  request.audit.unshift(entry);
  state.audit.unshift({ requestId: request.id, ...entry });
  return entry;
}

function seedState() {
  return { version: 1, requests: [], audit: [], updatedAt: now() };
}

async function loadState() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const parsed = JSON.parse(await fs.readFile(STORE, "utf8"));
    if (parsed.version !== 1 || !Array.isArray(parsed.requests)) throw new Error("Unsupported or invalid data store.");
    parsed.audit = Array.isArray(parsed.audit) ? parsed.audit : [];
    for (const request of parsed.requests) {
      request.prdVersions = Array.isArray(request.prdVersions) ? request.prdVersions : [];
      request.classificationHistory = Array.isArray(request.classificationHistory) ? request.classificationHistory : [{
        type: request.classification,
        confidence: request.confidence,
        rationale: request.rationale,
        at: request.updatedAt || request.createdAt
      }];
      request.conflicts = Array.isArray(request.conflicts) ? request.conflicts : [];
      request.tickets = Array.isArray(request.tickets) ? request.tickets : [];
      request.audit = Array.isArray(request.audit) ? request.audit : [];
      if (request.prd) {
        request.prd.version = request.prd.version || 1;
        request.prd.userStories = request.prd.userStories || [];
        request.prd.functionalRequirements = request.prd.functionalRequirements || [];
        request.prd.nonFunctionalRequirements = request.prd.nonFunctionalRequirements || [];
        request.prd.edgeCases = request.prd.edgeCases || [];
        request.prd.dependencies = request.prd.dependencies || [];
      }
      for (const ticket of request.tickets) ticket.prdVersion = ticket.prdVersion || 1;
      for (const entry of request.audit) {
        if (!parsed.audit.some(item => item.id === entry.id)) parsed.audit.push({ requestId: request.id, ...entry });
      }
    }
    return parsed;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const fresh = seedState();
    await fs.writeFile(STORE, JSON.stringify(fresh, null, 2), "utf8");
    return fresh;
  }
}

function persist() {
  state.updatedAt = now();
  const serialized = JSON.stringify(state, null, 2);
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    const temp = `${STORE}.tmp`;
    await fs.writeFile(temp, serialized, "utf8");
    await fs.rename(temp, STORE);
  });
  return writeQueue;
}

function serializedApi(req, res, url) {
  const task = apiQueue.then(async () => {
    const snapshot = JSON.stringify(state);
    try {
      return await api(req, res, url);
    } catch (error) {
      state = JSON.parse(snapshot);
      throw error;
    }
  });
  apiQueue = task.catch(() => {});
  return task;
}

function safeRequest(req) {
  const { id: requestId, title, description, kind, status, classification, confidence, rationale, questions, conversation, investigation, prd, prdVersions, tickets, conflicts, approvals, classificationHistory, requester, createdAt, updatedAt, audit: requestAudit } = req;
  return { id: requestId, title, description, kind, status, classification, confidence, rationale, questions, conversation, investigation, prd, prdVersions, tickets, conflicts, approvals, classificationHistory, requester, createdAt, updatedAt, audit: requestAudit };
}

function json(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(payload));
}

async function bodyJson(req) {
  let raw = "";
  let tooLarge = false;
  for await (const chunk of req) {
    if (tooLarge) continue;
    if (raw.length + chunk.length > 1024 * 1024) {
      tooLarge = true;
      raw = "";
    } else {
      raw += chunk;
    }
  }
  if (tooLarge) throw Object.assign(new Error("Request body exceeds 1 MB."), { status: 413 });
  try {
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw Object.assign(new Error("Request body must be a JSON object."), { status: 400 });
    }
    return parsed;
  }
  catch (error) {
    if (error.status) throw error;
    throw Object.assign(new Error("Request body must be valid JSON."), { status: 400 });
  }
}

function actorFrom(body) {
  const actor = typeof body.actor === "string" ? body.actor.trim().slice(0, 60) : "Demo user";
  const role = ROLES.includes(body.role) ? body.role : "requester";
  return { actor: actor || "Demo user", role };
}

function requireRole(role, allowed) {
  if (!allowed.includes(role) && role !== "admin") throw Object.assign(new Error(`This action requires one of these roles: ${allowed.join(", ")}.`), { status: 403 });
}

function findRequest(requestId) {
  const request = state.requests.find(item => item.id === requestId);
  if (!request) throw Object.assign(new Error("Request not found."), { status: 404 });
  return request;
}

function recompute(request) {
  const result = classify(request.description, request.conversation);
  request.classificationHistory = request.classificationHistory || [];
  if (request.classification !== result.type
    || request.confidence !== result.confidence
    || request.rationale !== result.rationale
    || request.classificationHistory.length === 0) {
    request.classificationHistory.unshift({ type: result.type, confidence: result.confidence, rationale: result.rationale, at: now() });
  }
  request.classification = result.type;
  request.confidence = result.confidence;
  request.rationale = result.rationale;
  request.questions = nextQuestion(request);
  if (["new", "gathering_context", "triage_ready"].includes(request.status)) {
    request.status = request.questions.length ? "gathering_context" : "triage_ready";
  }
  request.updatedAt = now();
}

function findContradictoryRequirement(request, text) {
  if (!["feature", "enhancement"].includes(request.classification)) return null;
  const current = text.toLowerCase();
  if (/\b(conflict|contradict|disagree)\b/.test(current)) {
    return request.conversation.find(message => message.type === "user" && message.text !== text)?.text || request.description;
  }
  const hasInclude = /\b(include|including|must contain|keep)\b/.test(current);
  const hasExclude = /\b(exclude|excluding|must not contain|omit)\b/.test(current);
  if (hasInclude === hasExclude) return null;
  const topics = ["account", "report", "customer", "agent", "field", "metric", "adjustment", "data"];
  const currentTopics = topics.filter(topic => current.includes(topic));
  for (const previous of request.conversation.filter(message => message.type === "user")) {
    const earlier = previous.text.toLowerCase();
    const opposite = hasInclude
      ? /\b(exclude|excluding|must not contain|omit)\b/.test(earlier)
      : /\b(include|including|must contain|keep)\b/.test(earlier);
    if (opposite && currentTopics.some(topic => earlier.includes(topic))) return previous.text;
  }
  return null;
}

function archivePrd(request) {
  if (!request.prd) return;
  request.prdVersions = request.prdVersions || [];
  request.prdVersions.push(JSON.parse(JSON.stringify(request.prd)));
  request.prd = null;
}

async function api(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/state") {
    return json(res, 200, { requests: state.requests.map(safeRequest), audit: state.audit, roles: ROLES, updatedAt: state.updatedAt });
  }
  if (req.method === "POST" && url.pathname === "/api/requests") {
    const body = await bodyJson(req);
    const text = typeof body.description === "string" ? body.description.trim() : "";
    if (text.length < 8) throw Object.assign(new Error("Describe the issue in at least 8 characters."), { status: 400 });
    const { actor, role } = actorFrom(body);
    const request = {
      id: id("req"),
      title: text.length > 72 ? `${text.slice(0, 69)}...` : text,
      description: text,
      kind: body.demoScenario === "failed" ? "failed-resolution" : "intake",
      status: "new",
      classification: "undetermined",
      confidence: 0,
      rationale: "",
      questions: [],
      conversation: [{ id: id("msg"), actor, role, text, at: now(), type: "user" }],
      investigation: null,
      prd: null,
      prdVersions: [],
      tickets: [],
      conflicts: [],
      approvals: [],
      classificationHistory: [],
      requester: actor,
      createdAt: now(),
      updatedAt: now(),
      audit: []
    };
    recompute(request);
    audit(request, actor, "intake_created", `Initial classification: ${request.classification}.`);
    state.requests.unshift(request);
    await persist();
    return json(res, 201, { request: safeRequest(request) });
  }
  const match = url.pathname.match(/^\/api\/requests\/([^/]+)\/(reply|action)$/);
  if (req.method === "POST" && match) {
    const request = findRequest(match[1]);
    const body = await bodyJson(req);
    const { actor, role } = actorFrom(body);
    if (match[2] === "reply") {
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (text.length < 2) throw Object.assign(new Error("Add a response before sending."), { status: 400 });
      if (request.status === "closed") throw Object.assign(new Error("This request is closed. Reopen it before adding information."), { status: 409 });
      request.conversation.push({ id: id("msg"), actor, role, text, at: now(), type: "user" });
      audit(request, actor, "context_added", text);
      const conflictingStatement = findContradictoryRequirement(request, text);
      if (conflictingStatement) {
        request.conflicts.push({ id: id("conflict"), statement: text, conflictsWith: conflictingStatement, status: "unresolved", raisedBy: actor, at: now() });
        request.status = "blocked_on_conflict";
        audit(request, actor, "conflict_detected", "A stakeholder input may conflict with an existing decision; agreed content was preserved.");
      }
      if (request.prd) {
        archivePrd(request);
        request.status = "gathering_context";
        audit(request, actor, "prd_invalidated", "New context invalidated the active PRD draft/approval; a new version requires review.");
      }
      recompute(request);
      if (request.conflicts.some(item => item.status === "unresolved")) request.status = "blocked_on_conflict";
      await persist();
      return json(res, 200, { request: safeRequest(request) });
    }

    const action = body.action;
    if (action === "investigate") {
      requireRole(role, ["engineer"]);
      if (request.classification !== "bug") throw Object.assign(new Error("Investigation is available for requests currently classified as bugs."), { status: 409 });
      if (request.investigation) throw Object.assign(new Error("An investigation already exists. Review its evidence rather than replacing it."), { status: 409 });
      request.investigation = makeInvestigation(request, body.mode || "standard");
      request.status = "investigating";
      audit(request, actor, "investigation_started", "Sandbox investigation started; no production systems were accessed.");
      await persist();
      return json(res, 200, { request: safeRequest(request) });
    }
    if (action === "propose_fix") {
      requireRole(role, ["engineer"]);
      if (!request.investigation) throw Object.assign(new Error("Investigate the issue before proposing a fix."), { status: 409 });
      if (request.investigation.proposedFix) throw Object.assign(new Error("A proposed fix already exists; it cannot be replaced without a new reviewed investigation."), { status: 409 });
      if (request.questions.length) throw Object.assign(new Error("Resolve the current evidence questions before proposing a fix."), { status: 409 });
      if (!request.investigation.fixture) throw Object.assign(new Error("No matching local sample fixture is available for a validated fix proposal."), { status: 409 });
      request.investigation.proposedFix = {
        summary: "Exclude pending adjustments from the assigned-account aggregation.",
        strategy: request.kind === "failed-resolution" ? "incomplete" : "corrected",
        state: "awaiting_tests",
        at: now()
      };
      request.status = "fix_proposed";
      audit(request, actor, "sandbox_fix_proposed", "Proposed an isolated sandbox change for review; no production change was made.");
      await persist();
      return json(res, 200, { request: safeRequest(request) });
    }
    if (action === "run_tests") {
      requireRole(role, ["engineer"]);
      if (!request.investigation || !request.investigation.proposedFix) throw Object.assign(new Error("Propose a sandbox fix before running the validation suite."), { status: 409 });
      if (request.investigation.proposedFix.state !== "awaiting_tests") throw Object.assign(new Error("This proposal has already been validated or rejected; repeated runs require a revised proposal."), { status: 409 });
      const validation = runCandidateTests(request.investigation.proposedFix.strategy);
      request.investigation.testRuns = request.investigation.testRuns || [];
      const run = { id: id("test"), result: validation.passed ? "passed" : "failed", at: now(), cases: validation.cases };
      request.investigation.testRuns.unshift(run);
      if (!validation.passed) {
        request.investigation.proposedFix.state = "rejected_by_tests";
        request.status = "needs_human_review";
        request.investigation.recovery = "Validation failed. The proposed change was not promoted. Revisit the business definition and fixtures, then escalate with this evidence.";
        audit(request, actor, "tests_failed", "Sandbox validation failed; the change was rejected and the case was escalated.");
      } else {
        request.investigation.proposedFix.state = "validated_in_sandbox";
        request.status = "awaiting_human_review";
        audit(request, actor, "tests_passed", "Sandbox tests passed. Human review is required before any deployment or PR integration.");
      }
      await persist();
      return json(res, 200, { request: safeRequest(request) });
    }
    if (action === "generate_prd") {
      requireRole(role, ["product_manager"]);
      if (request.classification !== "feature" && request.classification !== "enhancement") throw Object.assign(new Error("A product requirement must be classified before generating a PRD."), { status: 409 });
      if (request.conflicts.some(item => item.status === "unresolved")) throw Object.assign(new Error("Resolve stakeholder conflicts before generating a PRD."), { status: 409 });
      if (request.prd) throw Object.assign(new Error("A PRD already exists for the current context. Add new information to create a reviewed revision."), { status: 409 });
      request.prd = makePrd(request);
      request.prd.version = (request.prdVersions || []).length + 1;
      request.status = "prd_draft";
      audit(request, actor, "prd_generated", "Draft PRD generated from confirmed context; unresolved items remain explicit.");
      await persist();
      return json(res, 200, { request: safeRequest(request) });
    }
    if (action === "approve_prd") {
      requireRole(role, ["product_manager"]);
      if (!request.prd) throw Object.assign(new Error("Generate a PRD draft before requesting approval."), { status: 409 });
      if (!["approve", "reject"].includes(body.decision)) throw Object.assign(new Error("Decision must be approve or reject."), { status: 400 });
      if (request.prd.approval !== "pending") throw Object.assign(new Error("This PRD version already has a decision recorded."), { status: 409 });
      if (body.decision !== "reject" && (request.questions.length || request.prd.openQuestions.length)) throw Object.assign(new Error("Resolve the open questions before approving this PRD."), { status: 409 });
      if (body.decision !== "reject" && request.conflicts.some(item => item.status === "unresolved")) throw Object.assign(new Error("Resolve stakeholder conflicts before approving this PRD."), { status: 409 });
      const decision = body.decision === "reject" ? "rejected" : "approved";
      request.approvals.push({ actor, decision, at: now(), note: String(body.note || "").slice(0, 300) });
      request.prd.approval = decision;
      request.status = decision === "approved" ? "prd_approved" : "prd_changes_requested";
      audit(request, actor, `prd_${decision}`, String(body.note || "Stakeholder decision recorded."));
      await persist();
      return json(res, 200, { request: safeRequest(request) });
    }
    if (action === "create_ticket") {
      requireRole(role, ["product_manager", "engineer"]);
      if (!request.prd || request.prd.approval !== "approved") throw Object.assign(new Error("An approved PRD is required before creating an engineering ticket."), { status: 409 });
      if (request.tickets.some(ticket => ticket.prdVersion === request.prd.version)) {
        throw Object.assign(new Error("A ticket already exists for this approved PRD version."), { status: 409 });
      }
      const ticket = makeTicket(request);
      request.tickets.push(ticket);
      request.status = "ticket_open";
      audit(request, actor, "ticket_drafted", "Actionable ticket draft created in the local workflow; no external tracker was contacted.");
      await persist();
      return json(res, 201, { request: safeRequest(request) });
    }
    if (action === "resolve_conflict") {
      requireRole(role, ["product_manager"]);
      const conflictId = String(body.conflictId || "");
      const conflict = request.conflicts.find(item => item.id === conflictId && item.status === "unresolved");
      if (!conflict) throw Object.assign(new Error("No matching unresolved conflict was found."), { status: 404 });
      const resolution = typeof body.resolution === "string" ? body.resolution.trim() : "";
      if (resolution.length < 8) throw Object.assign(new Error("Record a resolution explaining how stakeholders will align."), { status: 400 });
      conflict.status = "resolved";
      conflict.resolution = resolution;
      conflict.resolvedBy = actor;
      conflict.resolvedAt = now();
      request.conversation.push({ id: id("msg"), actor, role, text: `Decision recorded: ${resolution}`, at: now(), type: "decision" });
      if (!request.conflicts.some(item => item.status === "unresolved")) request.status = request.prd ? "prd_draft" : (request.questions.length ? "gathering_context" : "triage_ready");
      audit(request, actor, "conflict_resolved", resolution);
      await persist();
      return json(res, 200, { request: safeRequest(request) });
    }
    if (action === "set_ticket_status") {
      requireRole(role, ["engineer", "product_manager"]);
      const ticket = request.tickets.find(item => item.id === body.ticketId);
      if (!ticket) throw Object.assign(new Error("Ticket not found."), { status: 404 });
      const allowed = ["open", "in_progress", "blocked", "done"];
      if (!allowed.includes(body.status)) throw Object.assign(new Error("Ticket status must be open, in_progress, blocked or done."), { status: 400 });
      ticket.status = body.status;
      ticket.updatedAt = now();
      request.status = request.tickets.every(item => item.status === "done") ? "awaiting_requester_validation" : "ticket_open";
      audit(request, actor, "ticket_status_changed", `Ticket is now ${body.status}.`);
      await persist();
      return json(res, 200, { request: safeRequest(request) });
    }
    if (action === "confirm_outcome") {
      requireRole(role, ["requester"]);
      if (request.status !== "awaiting_requester_validation") throw Object.assign(new Error("The requester can validate an outcome only after delivery is ready for validation."), { status: 409 });
      if (typeof body.successful !== "boolean") throw Object.assign(new Error("successful must be a boolean."), { status: 400 });
      const successful = body.successful;
      request.status = successful ? "closed" : "reopened";
      audit(request, actor, successful ? "outcome_confirmed" : "issue_reopened", successful ? "Requester confirmed the outcome addresses the original problem." : "Requester reported that the issue remains; follow-up is required.");
      await persist();
      return json(res, 200, { request: safeRequest(request) });
    }
    throw Object.assign(new Error("Unknown workflow action."), { status: 400 });
  }
  return json(res, 404, { error: "API route not found." });
}

async function serveFile(res, pathname) {
  const docs = new Set(["/README.md", "/ARCHITECTURE.md", "/DECISIONS.md", "/EVALUATION.md", "/LIMITATIONS.md"]);
  const isDoc = docs.has(pathname);
  let requested;
  try { requested = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1)); }
  catch {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    res.end("Invalid path.");
    return;
  }
  const base = isDoc ? ROOT : PUBLIC_DIR;
  const file = path.resolve(base, requested);
  if (!file.startsWith(`${base}${path.sep}`)) {
    res.writeHead(403); res.end("Forbidden"); return;
  }
  try {
    const contents = await fs.readFile(file);
    const type = path.extname(file) === ".md" ? "text/markdown; charset=utf-8" : MIME[path.extname(file)] || "application/octet-stream";
    res.writeHead(200, { "content-type": type, "cache-control": "no-cache" });
    res.end(contents);
  } catch (error) {
    if (error.code === "ENOENT") { res.writeHead(404); res.end("Not found"); return; }
    throw error;
  }
}

async function main() {
  state = await loadState();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    try {
      if (url.pathname.startsWith("/api/")) await serializedApi(req, res, url);
      else if (req.method === "GET") await serveFile(res, url.pathname);
      else json(res, 405, { error: "Method not allowed." });
    } catch (error) {
      const status = Number(error.status) || 500;
      if (status === 500) console.error("Request failed:", error);
      if (!res.headersSent) json(res, status, { error: status === 500 ? "The request could not be completed. Check the server log." : error.message });
    }
  });
  server.listen(PORT, "127.0.0.1", () => console.log(`Orbit is available at http://localhost:${PORT}`));
}

main().catch(error => { console.error("Startup failed:", error); process.exitCode = 1; });
