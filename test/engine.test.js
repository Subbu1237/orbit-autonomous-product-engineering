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

test("representative requests map to expected provisional categories", () => {
  const examples = [
    ["The dashboard is not working.", "bug"],
    ["The collection numbers are incorrect.", "bug"],
    ["We need AI to improve agent productivity.", "feature"],
    ["Customers are not receiving WhatsApp messages.", "bug"],
    ["The dialer is slow.", "bug"],
    ["Add a report download option.", "feature"],
    ["Make the existing dialer more efficient.", "enhancement"],
    ["The dialer call schedule setting is set for a different timezone.", "configuration"],
    ["This is a duplicate of the same issue already reported.", "duplicate"]
  ];
  for (const [description, expected] of examples) {
    const result = classify(description);
    assert.equal(result.type, expected, description);
    assert.ok(result.confidence >= 0 && result.confidence <= 1, description);
    assert.ok(result.rationale.length > 10, description);
  }
});

test("context answers remove already-resolved questions", () => {
  const description = "The collection dashboard is showing incorrect numbers.";
  const request = { classification: "bug", description, conversation: [{ text: description }] };
  assert.ok(nextQuestion(request).length > 0);
  request.conversation.push({ text: "Expected 120, got 114 since June 10; include all assigned accounts, reconcile to ledger; screenshot available; edge cases are missing values." });
  assert.deepEqual(nextQuestion(request), []);
});

test("agent productivity request is a product requirement and preserves unknown metrics", () => {
  const description = "We need AI to improve agent productivity.";
  const result = classify(description);
  assert.ok(["feature", "enhancement"].includes(result.type));
  const request = { title: description, classification: result.type, description, conversation: [{ text: description, type: "user" }], questions: [], conflicts: [] };
  const prd = makePrd(request);
  assert.match(prd.successMetrics[0], /pending stakeholder input/);
  assert.ok(prd.openQuestions.length > 0);
  assert.ok(nextQuestion(request).some(question => /numeric baseline and target/.test(question)));
  assert.ok(prd.userStories.length > 0);
  assert.ok(prd.functionalRequirements.length > 0);
  assert.ok(prd.nonFunctionalRequirements.length > 0);
  assert.ok(prd.edgeCases.length > 0);
  assert.ok(prd.dependencies.length > 0);

  request.conversation.push({ text: "Agents spend 20 minutes writing summaries today. Managers expect AI assistance to reduce wrap-up time by 20% within a quarter. Must support English and Telugu. Exclude legal hold accounts and respect approved consent. Current CRM is the source of truth; edge cases include a missing transcript." });
  const updatedPrd = makePrd(request);
  assert.match(updatedPrd.successMetrics[0], /20 minutes/);
  assert.match(updatedPrd.successMetrics[1], /20%/);
  assert.match(updatedPrd.successMetrics[0], /not independently verified/);
  assert.equal(updatedPrd.openQuestions.length, 0);
  assert.ok(updatedPrd.functionalRequirements.some(requirement => /support English and Telugu/.test(requirement)));
  assert.ok(updatedPrd.functionalRequirements.some(requirement => /legal hold/.test(requirement)));
  assert.ok(updatedPrd.edgeCases.some(edgeCase => /missing transcript/.test(edgeCase)));
  assert.ok(updatedPrd.dependencies.some(dependency => /CRM is the source of truth/.test(dependency)));
  assert.ok(updatedPrd.goals[0].includes("verify the baseline"));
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
