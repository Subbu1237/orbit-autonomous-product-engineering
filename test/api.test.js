const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const serverPath = path.join(root, "server.js");
let dataDir;
let server;
let baseUrl;
let port;

async function availablePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const chosen = listener.address().port;
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return chosen;
}

async function startServer() {
  port = await availablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir },
    stdio: "ignore"
  });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Test server exited during startup (${server.exitCode}).`);
    try {
      const response = await fetch(`${baseUrl}/api/state`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("Test server did not start in time.");
}

async function stopServer() {
  if (!server || server.exitCode !== null) return;
  const child = server;
  await new Promise(resolve => {
    child.once("exit", resolve);
    child.kill();
  });
  server = null;
}

async function post(route, body, role = "requester", actor = "Test user") {
  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, role, actor })
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error(`Non-JSON response (${response.status}): ${text.slice(0, 100)}`); }
  return { status: response.status, data };
}

async function getState() {
  const response = await fetch(`${baseUrl}/api/state`);
  assert.equal(response.status, 200);
  return response.json();
}

test("isolated HTTP API validates inputs, enforces workflow gates, and persists end-to-end", async t => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "orbit-api-test-"));
  await startServer();
  t.after(async () => {
    await stopServer();
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  await t.test("static routes and malformed inputs", async () => {
    let response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Request inbox/);
    response = await fetch(`${baseUrl}/README.md`);
    assert.equal(response.status, 200);
    response = await fetch(`${baseUrl}/api/not-a-route`);
    assert.equal(response.status, 404);
    response = await fetch(`${baseUrl}/not-a-file`);
    assert.equal(response.status, 404);
    response = await fetch(`${baseUrl}/%ZZ`);
    assert.equal(response.status, 400);
    response = await fetch(`${baseUrl}/%2e%2e%5cserver.js`);
    assert.ok([403, 404].includes(response.status), "path traversal must not expose server.js");
    response = await fetch(`${baseUrl}/`, { method: "POST" });
    assert.equal(response.status, 405);

    response = await fetch(`${baseUrl}/api/requests`, { method: "POST", body: "{" });
    assert.equal(response.status, 400);
    for (const body of ["null", "[]", "{}", JSON.stringify({ description: 12 }), JSON.stringify({ description: "short" })]) {
      response = await fetch(`${baseUrl}/api/requests`, { method: "POST", headers: { "content-type": "application/json" }, body });
      assert.equal(response.status, 400, body);
      assert.match((await response.json()).error, /JSON object|at least 8 characters/);
    }
    response = await fetch(`${baseUrl}/api/requests`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ description: "x".repeat(1024 * 1024 + 1) }) });
    assert.equal(response.status, 413);
    response = await fetch(`${baseUrl}/api/requests`, { method: "GET" });
    assert.equal(response.status, 404);
  });

  await t.test("unauthorized roles, missing resources, and closed-state validation", async () => {
    const created = await post("/api/requests", { description: "The dashboard is not working." });
    assert.equal(created.status, 201);
    const requestId = created.data.request.id;
    assert.equal(created.data.request.classification, "bug");
    assert.ok(created.data.request.confidence >= 0 && created.data.request.confidence <= 1);
    assert.equal((await post(`/api/requests/not-found/reply`, { text: "More context" })).status, 404);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "investigate" })).status, 403);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "not-an-action" }, "engineer")).status, 400);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "confirm_outcome", successful: true })).status, 409);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "confirm_outcome", successful: "yes" })).status, 409);
  });

  await t.test("bug investigation, bounded test failure, no false resolution, and complete audit", async () => {
    const created = await post("/api/requests", { description: "The collection dashboard is showing incorrect numbers.", demoScenario: "failed" });
    const requestId = created.data.request.id;
    assert.equal(created.data.request.status, "gathering_context");
    assert.ok(created.data.request.questions.length > 0);
    const reply = await post(`/api/requests/${requestId}/reply`, {
      text: "Expected 120, got 114 since June 10; include all assigned accounts, reconcile to ledger; timezone UTC; screenshot available."
    });
    assert.equal(reply.status, 200);
    assert.equal(reply.data.request.questions.length, 0);
    assert.equal(reply.data.request.classificationHistory.length, 2);
    assert.ok(reply.data.request.audit.some(item => item.action === "context_added"));

    let action = await post(`/api/requests/${requestId}/action`, { action: "investigate" }, "engineer");
    assert.equal(action.status, 200);
    assert.match(action.data.request.investigation.scope, /No production/);
    assert.match(action.data.request.investigation.evidence[1].finding, /synthetic reproduction/);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "investigate" }, "engineer")).status, 409);
    action = await post(`/api/requests/${requestId}/action`, { action: "propose_fix" }, "engineer");
    assert.equal(action.status, 200);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "propose_fix" }, "engineer")).status, 409);
    action = await post(`/api/requests/${requestId}/action`, { action: "run_tests" }, "engineer");
    assert.equal(action.status, 200);
    assert.equal(action.data.request.status, "needs_human_review");
    assert.equal(action.data.request.investigation.testRuns[0].result, "failed");
    assert.match(action.data.request.investigation.testRuns[0].cases[0].detail, /Expected 120; received 154/);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "run_tests" }, "engineer")).status, 409);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "confirm_outcome", successful: true })).status, 409);
    assert.equal(action.data.request.status, "needs_human_review");
    const state = await getState();
    assert.ok(state.audit.some(item => item.requestId === requestId && item.action === "tests_failed"));
    assert.equal(state.requests.find(item => item.id === requestId).status, "needs_human_review");
  });

  await t.test("PRD approval, idempotency, tickets, reopen, and revision history", async () => {
    const incomplete = await post("/api/requests", { description: "We need AI to improve agent productivity." });
    const incompleteId = incomplete.data.request.id;
    const draftWithOpenQuestions = await post(`/api/requests/${incompleteId}/action`, { action: "generate_prd" }, "product_manager");
    assert.equal(draftWithOpenQuestions.status, 200);
    assert.ok(draftWithOpenQuestions.data.request.questions.length > 0);
    assert.equal((await post(`/api/requests/${incompleteId}/action`, { action: "approve_prd", decision: "approve" }, "product_manager")).status, 409);

    const created = await post("/api/requests", { description: "We need AI to improve agent productivity." });
    const requestId = created.data.request.id;
    assert.equal(created.data.request.classification, "feature");
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "generate_prd" })).status, 403);
    const context = await post(`/api/requests/${requestId}/reply`, {
      text: "Collections agents lose time manually reviewing call notes because wrap-up is repetitive. Managers currently spend 12 minutes per account; target is to reduce this time by 20% within a quarter. Keep customer data masked; exclude accounts under legal hold; existing CRM notes remain authoritative."
    });
    assert.equal(context.status, 200);
    assert.equal(context.data.request.questions.length, 0);
    let prd = await post(`/api/requests/${requestId}/action`, { action: "generate_prd" }, "product_manager");
    assert.equal(prd.status, 200);
    for (const key of ["problem", "users", "userStories", "functionalRequirements", "nonFunctionalRequirements", "acceptanceCriteria", "edgeCases", "dependencies", "successMetrics", "openQuestions", "approval"]) {
      assert.ok(Object.hasOwn(prd.data.request.prd, key), `PRD is missing ${key}`);
    }
    assert.match(prd.data.request.prd.successMetrics[0], /12 minutes/);
    assert.match(prd.data.request.prd.successMetrics[1], /20%/);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "generate_prd" }, "product_manager")).status, 409);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "approve_prd", decision: "approve" })).status, 403);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "approve_prd", decision: "maybe" }, "product_manager")).status, 400);
    const approved = await post(`/api/requests/${requestId}/action`, { action: "approve_prd", decision: "approve" }, "product_manager");
    assert.equal(approved.status, 200);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "approve_prd", decision: "approve" }, "product_manager")).status, 409);
    let ticket = await post(`/api/requests/${requestId}/action`, { action: "create_ticket" }, "product_manager");
    assert.equal(ticket.status, 201);
    const ticketId = ticket.data.request.tickets[0].id;
    assert.equal(ticket.data.request.tickets[0].prdVersion, 1);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "create_ticket" }, "product_manager")).status, 409);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "set_ticket_status", ticketId, status: "done" })).status, 403);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "set_ticket_status", ticketId: "missing", status: "done" }, "engineer")).status, 404);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "set_ticket_status", ticketId, status: "unknown" }, "engineer")).status, 400);
    ticket = await post(`/api/requests/${requestId}/action`, { action: "set_ticket_status", ticketId, status: "done" }, "engineer");
    assert.equal(ticket.data.request.status, "awaiting_requester_validation");
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "confirm_outcome", successful: "yes" })).status, 400);
    const reopened = await post(`/api/requests/${requestId}/action`, { action: "confirm_outcome", successful: false });
    assert.equal(reopened.data.request.status, "reopened");
    await post(`/api/requests/${requestId}/action`, { action: "set_ticket_status", ticketId, status: "in_progress" }, "engineer");
    ticket = await post(`/api/requests/${requestId}/action`, { action: "set_ticket_status", ticketId, status: "done" }, "engineer");
    assert.equal(ticket.data.request.status, "awaiting_requester_validation");
    const closed = await post(`/api/requests/${requestId}/action`, { action: "confirm_outcome", successful: true });
    assert.equal(closed.data.request.status, "closed");
    assert.equal((await post(`/api/requests/${requestId}/reply`, { text: "Late reply" })).status, 409);

    const revised = await post(`/api/requests/${requestId}/reply`, { text: "New decision: managers also need an audited export of the approved productivity measurements." });
    assert.equal(revised.status, 409, "closed request cannot be mutated outside its workflow");

    const feature2 = await post("/api/requests", { description: "Add an option to download agent productivity reports." });
    const feature2Id = feature2.data.request.id;
    await post(`/api/requests/${feature2Id}/reply`, { text: "Managers currently spend 12 minutes per account manually comparing agent reports; target is to reduce this time by 20% within 3 months because the existing report has no export." });
    prd = await post(`/api/requests/${feature2Id}/action`, { action: "generate_prd" }, "product_manager");
    assert.equal(prd.status, 200);
    const approval2 = await post(`/api/requests/${feature2Id}/action`, { action: "approve_prd", decision: "approve" }, "product_manager");
    assert.equal(approval2.status, 200);
    const changed = await post(`/api/requests/${feature2Id}/reply`, { text: "Also retain an audit of which manager exported each report." });
    assert.equal(changed.status, 200);
    assert.equal(changed.data.request.prd, null);
    assert.equal(changed.data.request.prdVersions.length, 1);
    assert.equal(changed.data.request.prdVersions[0].approval, "approved");
    assert.equal((await post(`/api/requests/${feature2Id}/action`, { action: "create_ticket" }, "product_manager")).status, 409);
    const nextVersion = await post(`/api/requests/${feature2Id}/action`, { action: "generate_prd" }, "product_manager");
    assert.equal(nextVersion.data.request.prd.version, 2);
  });

  await t.test("policy reclassification and stakeholder conflict without silent replacement", async () => {
    const call = await post("/api/requests", { description: "The system is not allowing agents to call customers after 7 PM. Please fix this." });
    assert.equal(call.data.request.classification, "bug");
    const policy = await post(`/api/requests/${call.data.request.id}/reply`, { text: "The approved compliance policy requires calls to stop at 7 PM in this timezone." });
    assert.equal(policy.data.request.classification, "configuration");
    assert.equal(policy.data.request.classificationHistory.at(-1).type, "bug");
    assert.equal(policy.data.request.classificationHistory[0].type, "configuration");
    assert.match(policy.data.request.rationale, /approved policy/);
    assert.equal((await post(`/api/requests/${call.data.request.id}/action`, { action: "investigate" }, "engineer")).status, 409);

    const feature = await post("/api/requests", { description: "We need an option to download collection reports." });
    const requestId = feature.data.request.id;
    await post(`/api/requests/${requestId}/reply`, { text: "Reports must include all assigned accounts." }, "requester", "Stakeholder 1");
    const contradiction = await post(`/api/requests/${requestId}/reply`, { text: "Reports must exclude assigned accounts with pending adjustments." }, "requester", "Stakeholder 2");
    assert.equal(contradiction.data.request.status, "blocked_on_conflict");
    assert.equal(contradiction.data.request.conflicts.length, 1);
    assert.match(contradiction.data.request.conflicts[0].conflictsWith, /include all assigned accounts/);
    assert.equal(contradiction.data.request.conversation.length, 3);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "resolve_conflict", conflictId: contradiction.data.request.conflicts[0].id, resolution: "Resolve with stakeholders." })).status, 403);
    assert.equal((await post(`/api/requests/${requestId}/action`, { action: "generate_prd" }, "product_manager")).status, 409);
    const resolution = await post(`/api/requests/${requestId}/action`, {
      action: "resolve_conflict",
      conflictId: contradiction.data.request.conflicts[0].id,
      resolution: "Review both inclusion definitions with the report owner and record the approved rule before implementation."
    }, "product_manager");
    assert.equal(resolution.status, 200);
    assert.equal(resolution.data.request.conversation.length, 4);
    assert.equal(resolution.data.request.conflicts[0].status, "resolved");
    assert.match(resolution.data.request.conversation[1].text, /include all assigned/);
    assert.match(resolution.data.request.conversation[2].text, /exclude assigned/);
  });

  await t.test("concurrent intake and server restart preserve the isolated workflow state", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) =>
      post("/api/requests", { description: `The dialer is slow for test case ${index}.` })
    ));
    assert.ok(results.every(item => item.status === 201));
    const stateBeforeRestart = await getState();
    assert.equal(stateBeforeRestart.requests.length, 8 + 7);
    assert.ok(stateBeforeRestart.audit.length >= stateBeforeRestart.requests.length);
    await stopServer();
    await startServer();
    const stateAfterRestart = await getState();
    assert.equal(stateAfterRestart.requests.length, stateBeforeRestart.requests.length);
    assert.ok(stateAfterRestart.requests.some(item => item.investigation?.testRuns?.some(run => run.result === "failed")));
    assert.ok(stateAfterRestart.audit.some(item => item.action === "conflict_resolved"));
  });

  await t.test("persistence failure returns an error and rolls back in-memory state", async () => {
    const store = path.join(dataDir, "store.json");
    const backup = path.join(dataDir, "store.backup");
    await fs.rename(store, backup);
    await fs.mkdir(store);
    try {
      const failedWrite = await post("/api/requests", { description: "This request must not be persisted." });
      assert.equal(failedWrite.status, 500);
      assert.match(failedWrite.data.error, /could not be completed/);
    } finally {
      await fs.rmdir(store);
      await fs.rename(backup, store);
      await fs.rm(`${store}.tmp`, { force: true });
    }
    const state = await getState();
    assert.ok(!state.requests.some(item => item.description === "This request must not be persisted."));
    const recovered = await post("/api/requests", { description: "A subsequent write should recover." });
    assert.equal(recovered.status, 201);
  });
});
