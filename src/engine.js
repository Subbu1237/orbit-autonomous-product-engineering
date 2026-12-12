const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "need", "want", "please", "system", "users", "agents", "allowing"]);
const crypto = require("node:crypto");
const { inspectFixture } = require("../sandbox/collection");

function now() { return new Date().toISOString(); }
function id(prefix) { return `${prefix}-${crypto.randomUUID().slice(0, 8)}`; }

function tokens(text) {
  return new Set(String(text || "").toLowerCase().match(/[a-z0-9]+/g)?.filter(word => word.length > 2 && !STOP_WORDS.has(word)) || []);
}

function classify(description, conversation = []) {
  const text = [description, ...conversation.map(message => message.text)].join(" ").toLowerCase();
  const operational = /\b(config|configuration|permission|role|setting|schedule|policy|compliance|after 7|after seven|timezone|feature flag)\b/.test(text);
  const duplicate = /\b(duplicate|already reported|same issue|recurring|again)\b/.test(text);
  const enhancement = /\b(improve|faster|easier|optimi[sz]e|enhance|more efficient)\b/.test(text);
  const bug = /\b(bug|broken|incorrect|wrong|not working|fails|error|slow|not allowing|stopped|missing messages|not receiving|not delivered|numbers do not match|numbers don't match)\b/.test(text);
  const feature = /\b(add|new option|download|export|we need|would like|build|create|ai to|want a way)\b/.test(text);
  const confirmedPolicy = /\b(approved|intentional|compliance policy|policy requires|configured to block|configured restriction)\b/.test(text);
  if (duplicate) return { type: "duplicate", confidence: 0.78, rationale: "The description suggests this may match a previously reported or recurring issue. I need a reference or matching evidence before merging it." };
  if (operational && confirmedPolicy) return { type: "configuration", confidence: 0.82, rationale: "New context confirms an approved policy or intentional setting. This is not currently evidenced as a product defect; verify scope and configuration with the policy owner." };
  if (operational && !bug) return { type: "configuration", confidence: 0.66, rationale: "The request mentions a policy, permission, schedule or setting, so a configuration or operational cause is plausible. Confirm the intended rule before changing anything." };
  if (enhancement && !bug && !feature) return { type: "enhancement", confidence: 0.7, rationale: "The request asks to improve an existing capability rather than describing a clear failure or a wholly new capability." };
  if (bug && operational) return { type: "bug", confidence: 0.55, rationale: "The reported behavior sounds broken, but the stated policy or configuration context could make it intentional. Classification is provisional pending confirmation." };
  if (bug) return { type: "bug", confidence: 0.76, rationale: "The description reports incorrect, failing or unavailable behavior. Expected behavior and a reproducible example are still needed." };
  if (feature) return { type: "feature", confidence: 0.7, rationale: "The request appears to propose a new capability. I need the underlying user problem and measurable outcome before treating the proposed solution as settled." };
  return { type: "undetermined", confidence: 0.34, rationale: "There is not enough evidence to distinguish a defect, product change or operational issue. I will ask for the smallest missing piece of context." };
}

function allText(request) {
  return [request.description, ...request.conversation.map(message => message.text)].join(" ").toLowerCase();
}

function conversationStatements(request) {
  return request.conversation.flatMap(message => message.text.split(/[.!?;\n]+/).map(part => part.trim())).filter(Boolean);
}

function metricEvidence(request) {
  const statements = conversationStatements(request);
  return {
    baseline: statements.filter(statement => /\d/.test(statement) && /\b(baseline|currently|today|per day|per week|per account)\b/i.test(statement)),
    target: statements.filter(statement => /\d/.test(statement) && /\b(target|expect|aim|goal|reduce|increase|within|by)\b/i.test(statement))
  };
}

function nextQuestion(request) {
  const text = allText(request);
  const type = request.classification;
  const questions = [];
  if (type === "bug") {
    if (!/\b(expected|should|supposed to|used to|previously|correct number|correctly)\b/.test(text)) questions.push("What did you expect to happen, and what happened instead? Share one concrete example if you can.");
    if (!/\b(when|date|time|since|started|today|yesterday|release|version)\b/.test(text)) questions.push("When did you first notice this, and can you narrow it to a date, time window, release, or change?");
    if (/collection|number|amount|total|dashboard/.test(text) && !/\b(filter|portfolio|account|definition|timezone|window|include|exclude|reconcile)\b/.test(text)) questions.push("Which metric, time window, and population should the dashboard include? What source or report can we reconcile against?");
    if (/after 7|after seven|call customers|calling customers|dialer/.test(text) && !/\b(compliance|policy|approved|configuration|timezone|market|local time)\b/.test(text)) questions.push("Is there an approved calling-hours policy for this market and timezone? I’ll verify whether the block is expected before classifying it as a defect.");
    if (/\b(log|trace|request id|account id|screenshot|reproduce|steps)\b/.test(text) === false) questions.push("Can you share safe reproduction steps or a redacted example/reference ID? Please do not include customer personal data.");
  } else if (type === "feature" || type === "enhancement") {
    if (!/\b(customer|agent|collector|manager|user|team|affected)\b/.test(text)) questions.push("Who is affected, and in what part of their work does this problem occur?");
    const metrics = metricEvidence(request);
    if (!metrics.baseline.length || !metrics.target.length) questions.push("What numeric baseline and target should we use to measure success? Please identify any value that is still unknown.");
    if (!/\b(problem|because|currently|today|manual|pain|workaround|friction|challenge)\b/.test(text)) questions.push("What is the underlying problem or workaround today? I won’t assume the proposed solution is the only option.");
    if (questions.length < 2 && !/\b(edge cases?|exceptions?|constraints?|dependencies|approvals?|existing|current systems)\b/.test(text)) questions.push("Are there important constraints, exceptions, existing tools, or dependencies we should account for?");
  } else if (type === "configuration") {
    if (!/\b(expected|policy|approved|owner|market|timezone)\b/.test(text)) questions.push("What is the approved policy or intended configuration, who owns it, and which market/timezone applies?");
    if (!/\b(all|some|specific|agents|team|role|scope)\b/.test(text)) questions.push("Who is affected: all users, a specific team, role, or account?");
  } else if (type === "duplicate") {
    if (!/\b(ticket|request|issue)[\s:#-]*[a-z0-9-]{3,}\b/.test(text)) questions.push("Can you share the related request or ticket reference so I can compare evidence without merging distinct incidents?");
  } else {
    questions.push("Which user or workflow is affected, and what are they trying to accomplish?");
    questions.push("What happened, what did you expect, and when did you first notice the difference?");
  }
  return questions.slice(0, 3);
}

function makeInvestigation(request, mode) {
  const text = allText(request);
  const shared = [...tokens(text)].slice(0, 8);
  const metric = /collection|number|amount|total|dashboard/.test(text);
  const hours = /after 7|after seven|call customers|calling customers|dialer/.test(text);
  const fixture = metric ? inspectFixture() : null;
  return {
    mode,
    scope: "Isolated demo fixtures only. No production logs, APIs, customer records, databases or source repositories were accessed.",
    evidence: [
      { source: "Intake and conversation", finding: `Captured ${request.conversation.length} user/stakeholder message(s); key terms: ${shared.join(", ") || "not yet established"}.` },
      { source: "Reproduction assessment", finding: fixture ? `The local sample app reproduces a similar aggregation defect: expected ${fixture.expected}, legacy calculator returned ${fixture.actual}. This is a synthetic reproduction, not the requester's production data.` : request.conversation.length > 1 ? "A concrete example was supplied; no matching local sample fixture is available, so exact reproduction remains unverified." : "Not reproducible yet: expected-versus-actual details and a safe sample are still required." },
      { source: metric ? "Aggregation fixture" : hours ? "Policy/configuration fixture" : "Application behavior fixture", finding: metric ? "Compare the dashboard's metric definition, aggregation window, filters and authoritative source before asserting a calculation defect." : hours ? "Check approved calling-hours policy and per-market timezone/configuration before proposing a behavior change." : "Inspect only authorized test fixtures and verify the behavior against a confirmed acceptance condition." }
    ],
    hypotheses: metric ? ["Different date windows or timezone boundaries", "Population/filter mismatch", "Metric definition drift between dashboard and source report"] : hours ? ["Intentional compliance policy", "Incorrect market timezone or schedule configuration", "Unexpected application restriction"] : ["Input/state validation mismatch", "Recent configuration or dependency change", "Unconfirmed expected behavior"],
    missingEvidence: request.questions.slice(),
    proposedFix: null,
    testRuns: [],
    recovery: null,
    fixture
  };
}

function answersFor(request, pattern) {
  const texts = request.conversation.map(message => message.text).join(" ");
  const unique = [...new Set(texts.split(/[.!?;,\n]+/).map(part => part.trim()).filter(part => part.length > 12))];
  const useCase = unique.slice(1, 3).join(" ") || "The user workflow and its measurable baseline still need stakeholder confirmation.";
  return { texts, useCase, pattern };
}

function makePrd(request) {
  const { useCase, texts } = answersFor(request);
  const statements = conversationStatements(request);
  const metrics = metricEvidence(request);
  const confirmedRequirements = statements.filter(statement => /\b(must|should|exclude|include|respect|support|source of truth|retain|require)\b/i.test(statement));
  const reportedEdgeCases = statements.filter(statement => /\b(edge case|missing|stale|empty|exception|legal hold)\b/i.test(statement));
  const reportedDependencies = statements.filter(statement => /\b(existing|CRM|source of truth|integrat|depend|third.party)\b/i.test(statement));
  const open = [...request.questions];
  if ((!metrics.baseline.length || !metrics.target.length) && !open.some(question => /\b(business outcome|measure|baseline|target|success)\b/i.test(question))) {
    open.push("Confirm a numeric baseline and target with the request owner before treating success thresholds as agreed.");
  }
  const conflicts = request.conflicts.filter(item => item.status === "unresolved");
  const userSegment = /\b(agent|collector)\b/i.test(texts) ? "Agents/collectors" : "Affected user segment to be confirmed";
  const problem = useCase;
  return {
    title: request.title,
    version: 1,
    problem,
    users: userSegment,
    userStories: [`As a ${userSegment.toLowerCase()}, I want to address ${problem} so that the agreed business outcome improves.`],
    goals: [metrics.baseline.length && metrics.target.length
      ? "Reduce the reported workflow friction; verify the baseline and approve the proposed target before release."
      : "Reduce workflow friction; agree on a measurable baseline and target before release."],
    nonGoals: ["Do not assume the proposed solution is the only viable approach.", "No production behavior changes without policy, approval and release controls."],
    functionalRequirements: confirmedRequirements.length
      ? confirmedRequirements.map(statement => `Honor the confirmed requirement: ${statement}`)
      : ["Confirm the workflow and user needs with stakeholders before choosing the implementation."],
    nonFunctionalRequirements: ["Preserve existing access controls and applicable business/compliance rules.", "Measure performance and reliability against stakeholder-agreed targets before release."],
    alternatives: ["Improve the current workflow or configuration", "Provide guidance/automation in the existing interface", "Build a new capability only if existing options do not address the need"],
    acceptanceCriteria: [
      "Given the confirmed user segment and use case, the workflow supports the agreed outcome.",
      "Measure baseline and target using a stakeholder-approved metric.",
      ...confirmedRequirements.map(statement => `Verify the requirement is met: ${statement}`),
      "Unresolved edge cases and dependencies are explicitly reviewed before implementation."
    ],
    edgeCases: [...new Set([...reportedEdgeCases, "Missing or stale source data", "Users without permission or with incomplete context", "Exceptions defined by stakeholder-approved business rules"])],
    dependencies: [...reportedDependencies.map(statement => `Reported dependency or system context: ${statement}`), "Confirm existing systems, data sources, permissions, and owners with stakeholders."],
    successMetrics: [
      metrics.baseline.length
        ? `Reported baseline (stakeholder-provided, not independently verified): ${metrics.baseline.join("; ")}`
        : "Baseline: pending stakeholder input",
      metrics.target.length
        ? `Proposed target (stakeholder-provided, not yet approved): ${metrics.target.join("; ")}`
        : "Target: pending stakeholder input; do not infer a numeric goal"
    ],
    openQuestions: [...open, ...conflicts.map(item => `Resolve stakeholder conflict: ${item.statement}`)],
    decisions: request.conversation.filter(message => message.type === "decision").map(message => ({ text: message.text, at: message.at })),
    approval: "pending",
    updatedAt: now()
  };
}

function makeTicket(request) {
  return { id: id("ticket"), prdVersion: request.prd.version, title: request.title, status: "open", description: request.prd.problem, acceptanceCriteria: request.prd.acceptanceCriteria, dependencies: request.prd.openQuestions, createdAt: now(), updatedAt: now() };
}

module.exports = { classify, nextQuestion, makeInvestigation, makePrd, makeTicket };
