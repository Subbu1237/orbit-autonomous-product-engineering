const test = require("node:test");
const assert = require("node:assert/strict");
const { classify, nextQuestion, makeInvestigation, makePrd, makeTicket } = require("../src/engine");
const { inspectFixture, runCandidateTests } = require("../sandbox/collection");

test("ambiguous collection dashboard report is a provisional bug and requests evidence", () => {
  const result = classify("The collection dashboard is showing incorrect numbers.");
  assert.equal(result.type, "bug");
  assert.ok(nextQuestion({ classification: result.type, description: "The collection dashboard is showing incorrect numbers.", conversation: [] }).length > 0);
});

test("policy context revises after-7-PM report to configuration", () => {
  const result = classify("The system is not allowing agents to call customers after 7 PM. Approved compliance policy requires this.");
  assert.equal(result.type, "configuration");
});

test("agent productivity request is a product requirement and preserves unknown metrics", () => {
  const description = "We need AI to improve agent productivity.";
  const result = classify(description);
  assert.ok(["feature", "enhancement"].includes(result.type));
  const request = { title: description, classification: result.type, description, conversation: [{ text: description, type: "user" }], questions: [], conflicts: [] };
  const prd = makePrd(request);
  assert.match(prd.successMetrics[0], /pending stakeholder input/);
  assert.ok(prd.openQuestions.length > 0);
});

test("sandbox investigation explicitly denies production access and starts without a fabricated fix", () => {
  const request = { description: "incorrect dashboard total", conversation: [{ text: "incorrect dashboard total" }], questions: ["What should the total be?"] };
  const investigation = makeInvestigation(request, "standard");
  assert.match(investigation.scope, /No production/);
  assert.equal(investigation.proposedFix, null);
  assert.ok(investigation.missingEvidence.length);
  assert.equal(investigation.fixture.expected, 120);
  assert.equal(investigation.fixture.actual, 154);
});

test("sandbox candidate validation executes meaningful pass and fail assertions", () => {
  assert.equal(runCandidateTests("corrected").passed, true);
  const incomplete = runCandidateTests("incomplete");
  assert.equal(incomplete.passed, false);
  assert.ok(incomplete.cases.some(item => item.result === "failed" && item.name === "exclude_pending_adjustments"));
  assert.deepEqual(inspectFixture(), { expected: 120, actual: 154, rowCount: 3, source: "sandbox/collection.js" });
});

test("ticket draft carries acceptance criteria and explicit dependencies", () => {
  const request = { title: "Export report", prd: { problem: "Users need reports", acceptanceCriteria: ["Export data"], openQuestions: ["Confirm permissions"] } };
  const ticket = makeTicket(request);
  assert.deepEqual(ticket.acceptanceCriteria, ["Export data"]);
  assert.deepEqual(ticket.dependencies, ["Confirm permissions"]);
});
