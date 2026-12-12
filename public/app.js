const ROLE_NAMES = { requester: "Requester", product_manager: "Product manager", engineer: "Engineer", admin: "Admin" };
const SCENARIOS = {
  bug: "The collection dashboard is showing incorrect numbers.",
  productivity: "We need AI to improve agent productivity.",
  calling: "The system is not allowing agents to call customers after 7 PM. Please fix this.",
  conflict: "We need an option to download collection reports.",
  failed: "The collection dashboard shows an incorrect total compared with the source report."
};
const state = { requests: [], audit: [], selectedId: null, role: localStorage.getItem("orbit-role") || "requester", actor: localStorage.getItem("orbit-actor") || "Demo Requester", view: "inbox", filter: "all" };

const $ = selector => document.querySelector(selector);
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const titleCase = value => String(value || "").replaceAll("_", " ").replace(/\b\w/g, char => char.toUpperCase());
const timeAgo = value => {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return new Date(value).toLocaleDateString();
};

function toast(message) {
  const item = $("#toast");
  item.textContent = message;
  item.classList.add("visible");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => item.classList.remove("visible"), 3000);
}

async function api(url, data) {
  const response = await fetch(url, {
    method: data ? "POST" : "GET",
    headers: data ? { "content-type": "application/json" } : {},
    body: data ? JSON.stringify({ ...data, actor: state.actor, role: state.role }) : undefined
  });
  let result;
  try { result = await response.json(); }
  catch { throw new Error(`Server returned an invalid response (${response.status}).`); }
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}

async function refresh(keepDrawer = true) {
  try {
    const data = await api("/api/state");
    state.requests = data.requests;
    state.audit = data.audit;
    render();
    if (keepDrawer && state.selectedId) {
      const request = getSelected();
      if (request) renderDrawer(request);
      else closeDrawer();
    }
  } catch (error) {
    toast(error.message);
  }
}

function getSelected() { return state.requests.find(item => item.id === state.selectedId); }
function getStatusLabel(status) {
  return ({
    new: "New", gathering_context: "Needs context", investigating: "Investigating", fix_proposed: "Fix proposed",
    needs_human_review: "Escalated", awaiting_human_review: "Human review", prd_draft: "PRD draft",
    prd_approved: "Approved", prd_changes_requested: "Changes requested", blocked_on_conflict: "Conflict blocked",
    ticket_open: "Ticket open", awaiting_requester_validation: "Validate outcome", reopened: "Reopened", closed: "Resolved", triage_ready: "Ready for triage"
  })[status] || titleCase(status);
}
function statusClass(status) {
  if (["blocked_on_conflict", "needs_human_review", "prd_changes_requested"].includes(status)) return "status-blocked";
  if (["closed"].includes(status)) return "status-done";
  if (["new", "gathering_context", "investigating", "prd_draft", "ticket_open", "reopened"].includes(status)) return "status-active";
  return "";
}
function can(role) { return state.role === "admin" || state.role === role || (Array.isArray(role) && role.includes(state.role)); }

function render() {
  const visible = state.requests.filter(request => {
    if (state.filter === "all") return true;
    if (state.filter === "open") return request.status !== "closed";
    return request.classification === state.filter;
  });
  $("#request-list").innerHTML = visible.map(request => `<div class="request-row" data-id="${escapeHtml(request.id)}" tabindex="0" role="button" aria-label="Open request ${escapeHtml(request.title)}">
    <div><div class="request-title">${escapeHtml(request.title)}</div><div class="request-subtitle">${escapeHtml(request.id)} · ${request.conversation.length} message${request.conversation.length === 1 ? "" : "s"}</div></div>
    <div><span class="badge badge-${escapeHtml(request.classification)}">${escapeHtml(titleCase(request.classification))}</span></div>
    <div><span class="status ${statusClass(request.status)}">${escapeHtml(getStatusLabel(request.status))}</span></div>
    <div class="updated">${escapeHtml(timeAgo(request.updatedAt))}</div>
  </div>`).join("");
  $("#empty-state").classList.toggle("hidden", state.requests.length > 0);
  $("#request-list").classList.toggle("hidden", state.requests.length === 0);
  $("#inbox-count").textContent = String(state.requests.filter(item => item.status !== "closed").length);
  $("#metric-open").textContent = String(state.requests.filter(item => item.status !== "closed").length);
  $("#metric-context").textContent = String(state.requests.filter(item => item.questions.length && item.status !== "closed").length);
  $("#metric-review").textContent = String(state.requests.filter(item => ["awaiting_human_review", "needs_human_review", "prd_draft", "blocked_on_conflict", "awaiting_requester_validation"].includes(item.status)).length);
  $("#metric-done").textContent = String(state.requests.filter(item => item.status === "closed").length);
  $("#actor-label").textContent = state.actor;
  renderAudit();
}

function renderAudit() {
  const items = state.requests.flatMap(request => request.audit.map(entry => ({ ...entry, requestTitle: request.title, requestId: request.id })))
    .sort((a, b) => new Date(b.at) - new Date(a.at));
  $("#global-audit").innerHTML = items.length ? items.map(item => `<div class="audit-entry"><small>${escapeHtml(new Date(item.at).toLocaleString())}<br>${escapeHtml(item.actor)}</small><p><b>${escapeHtml(titleCase(item.action.replaceAll("_", " ")))}</b> · <a href="#" data-open="${escapeHtml(item.requestId)}">${escapeHtml(item.requestTitle)}</a><br><span class="small-muted">${escapeHtml(item.detail)}</span></p></div>`).join("") : `<div class="empty-state"><div class="empty-icon">◷</div><b>No recorded activity</b><p>Actions will appear here with timestamps and actors.</p></div>`;
}

function openDrawer(requestId) {
  state.selectedId = requestId;
  const request = state.requests.find(item => item.id === requestId);
  if (request) renderDrawer(request);
}
function closeDrawer() {
  state.selectedId = null;
  $("#modal-root").innerHTML = "";
}

function actionButton(action, label, style = "button-soft", extra = "") {
  return `<button class="button ${style}" data-action="${escapeHtml(action)}" ${extra}>${escapeHtml(label)}</button>`;
}

function renderDrawer(request) {
  const allowedInvestigation = request.classification === "bug" && can("engineer");
  const unresolved = request.conflicts.filter(conflict => conflict.status === "unresolved");
  const actions = [];
  if (allowedInvestigation && !request.investigation) actions.push(actionButton("investigate", "Investigate in sandbox", "button-purple"));
  if (allowedInvestigation && request.investigation && !request.investigation.proposedFix && !request.questions.length) actions.push(actionButton("propose_fix", "Propose sandbox fix"));
  if (allowedInvestigation && request.investigation?.proposedFix?.state === "awaiting_tests") actions.push(actionButton("run_tests", "Run validation tests", "button-purple"));
  if (["feature", "enhancement"].includes(request.classification) && can("product_manager")) {
    if (!request.prd) {
      if (!unresolved.length) actions.push(actionButton("generate_prd", "Generate PRD draft", "button-purple"));
    }
    else if (request.prd.approval === "pending") {
      if (request.questions.length || request.prd.openQuestions.length || unresolved.length) {
        actions.push(actionButton("approve_prd", "Resolve open questions before approval", "button-purple", "disabled"));
      } else {
        actions.push(actionButton("approve_prd", "Approve PRD", "button-purple"));
      }
      actions.push(actionButton("reject_prd", "Request changes", "button-warn"));
    } else if (request.prd.approval === "approved" && !request.tickets.some(ticket => ticket.prdVersion === request.prd.version)) actions.push(actionButton("create_ticket", "Create ticket draft"));
  }
  if (request.investigation?.proposedFix?.state === "validated_in_sandbox" && can("engineer")) actions.push(actionButton("escalate", "Request human review"));
  if (request.status === "awaiting_requester_validation" && can("requester")) {
    actions.push(actionButton("confirm_success", "Problem solved", "button-purple"));
    actions.push(actionButton("confirm_failure", "Still unresolved", "button-warn"));
  }
  const conflictHTML = request.conflicts.length ? `<div class="detail-card"><h3>Stakeholder conflicts</h3>${request.conflicts.map(conflict => `<div class="conflict-item"><p>${escapeHtml(conflict.statement)}</p>${conflict.conflictsWith ? `<p><b>Conflicts with:</b> ${escapeHtml(conflict.conflictsWith)}</p>` : ""}<p class="small-muted">Raised by ${escapeHtml(conflict.raisedBy)} · ${escapeHtml(titleCase(conflict.status))}</p>${conflict.resolution ? `<p><b>Resolution:</b> ${escapeHtml(conflict.resolution)}</p>` : ""}${conflict.status === "unresolved" && can("product_manager") ? `<form class="conflict-form" data-conflict="${escapeHtml(conflict.id)}"><textarea aria-label="Conflict resolution" placeholder="Record the decision and how the previous agreement is handled" required></textarea><div class="action-row"><button class="button button-purple" type="submit">Record resolution</button></div></form>` : ""}</div>`).join("")}</div>` : "";
  const questionHTML = request.questions.length ? `<div class="detail-card"><h3>Context still needed <span class="badge badge-undetermined">${request.questions.length} open</span></h3><ol class="question-list">${request.questions.map(question => `<li>${escapeHtml(question)}</li>`).join("")}</ol></div>` : `<div class="detail-card"><h3>Context check</h3><p>No immediate follow-up question is detected. Review any open questions and confirm the evidence is sufficient before acting.</p></div>`;
  const conversationHTML = request.conversation.map(message => `<div class="message ${message.type === "decision" ? "decision" : ""}"><div class="message-meta">${escapeHtml(message.actor)} · ${escapeHtml(titleCase(message.role))} · ${escapeHtml(timeAgo(message.at))}</div>${escapeHtml(message.text)}</div>`).join("");
  const investigationHTML = request.investigation ? `<div class="detail-card"><h3>Sandbox investigation</h3><p>${escapeHtml(request.investigation.scope)}</p>${request.investigation.evidence.map(item => `<div class="evidence-item"><b>${escapeHtml(item.source)}</b><p>${escapeHtml(item.finding)}</p></div>`).join("")}<h3 style="margin-top:10px">Potential causes to verify</h3><ul class="data-list">${request.investigation.hypotheses.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul>${request.investigation.proposedFix ? `<p><b>Proposed change:</b> ${escapeHtml(request.investigation.proposedFix.summary)} <span class="approval-status">${escapeHtml(titleCase(request.investigation.proposedFix.state))}</span></p>` : ""}${request.investigation.recovery ? `<p class="rationale">${escapeHtml(request.investigation.recovery)}</p>` : ""}${(request.investigation.testRuns || []).map(run => `<div class="evidence-item"><b>Validation run · ${escapeHtml(new Date(run.at).toLocaleString())}</b><span class="${run.result === "passed" ? "test-pass" : "test-fail"}">${escapeHtml(run.result.toUpperCase())}</span>${run.cases.map(test => `<p>${escapeHtml(test.name)} — ${escapeHtml(test.detail)}</p>`).join("")}</div>`).join("")}</div>` : "";
  const prdHTML = request.prd ? `<div class="detail-card"><h3>Product requirement draft · v${escapeHtml(request.prd.version)}</h3><p><b>Problem:</b> ${escapeHtml(request.prd.problem)}</p><p><b>Target users:</b> ${escapeHtml(request.prd.users)}</p><p><b>User stories:</b></p><ul class="data-list">${request.prd.userStories.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul><p><b>Goals:</b> ${request.prd.goals.map(escapeHtml).join(" ")}</p><p><b>Functional requirements:</b></p><ul class="data-list">${request.prd.functionalRequirements.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul><p><b>Non-functional requirements:</b></p><ul class="data-list">${request.prd.nonFunctionalRequirements.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul><p><b>Alternative approaches:</b></p><ul class="data-list">${request.prd.alternatives.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul><p><b>Acceptance criteria:</b></p><ul class="data-list">${request.prd.acceptanceCriteria.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul><p><b>Edge cases:</b></p><ul class="data-list">${request.prd.edgeCases.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul><p><b>Dependencies:</b></p><ul class="data-list">${request.prd.dependencies.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul><p><b>Success metrics:</b> ${request.prd.successMetrics.map(escapeHtml).join("; ")}</p><p><b>Open questions:</b></p><ul class="data-list">${request.prd.openQuestions.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul>${request.prd.decisions.length ? `<p><b>Recorded decisions:</b> ${request.prd.decisions.map(item => escapeHtml(item.text)).join(" · ")}</p>` : ""}<p><span class="approval-status">Approval: ${escapeHtml(titleCase(request.prd.approval))}</span></p></div>` : "";
  const prdHistoryHTML = request.prdVersions?.length ? `<div class="detail-card"><h3>Previous PRD versions</h3>${request.prdVersions.map(version => `<div class="evidence-item"><b>Version ${escapeHtml(version.version)} · ${escapeHtml(titleCase(version.approval))}</b><p>${escapeHtml(version.problem)}</p></div>`).join("")}</div>` : "";
  const classificationHistoryHTML = request.classificationHistory?.length > 1 ? `<div class="detail-card"><h3>Classification history</h3>${request.classificationHistory.map(item => `<div class="evidence-item"><b>${escapeHtml(titleCase(item.type))} · ${Math.round(item.confidence * 100)}%</b><p>${escapeHtml(item.rationale)}</p><p class="small-muted">${escapeHtml(new Date(item.at).toLocaleString())}</p></div>`).join("")}</div>` : "";
  const ticketsHTML = request.tickets.length ? `<div class="detail-card"><h3>Engineering tickets · local drafts</h3>${request.tickets.map(ticket => `<div class="evidence-item"><b>${escapeHtml(ticket.id)} · ${escapeHtml(ticket.title)}</b><p>Status: ${escapeHtml(titleCase(ticket.status))}</p>${can(["engineer", "product_manager"]) ? `<div class="action-row"><select class="select-control ticket-status" data-ticket="${escapeHtml(ticket.id)}" aria-label="Ticket status"><option value="open" ${ticket.status === "open" ? "selected" : ""}>Open</option><option value="in_progress" ${ticket.status === "in_progress" ? "selected" : ""}>In progress</option><option value="blocked" ${ticket.status === "blocked" ? "selected" : ""}>Blocked</option><option value="done" ${ticket.status === "done" ? "selected" : ""}>Done</option></select></div>` : ""}</div>`).join("")}<p class="small-muted">No external ticket tracker is connected.</p></div>` : "";
  const historyHTML = request.audit.length ? `<div class="detail-card"><h3>Audit history</h3>${request.audit.slice(0, 8).map(item => `<div class="audit-entry"><small>${escapeHtml(timeAgo(item.at))}<br>${escapeHtml(item.actor)}</small><p><b>${escapeHtml(titleCase(item.action.replaceAll("_", " ")))}</b><br><span class="small-muted">${escapeHtml(item.detail)}</span></p></div>`).join("")}</div>` : "";
  const replyAllowed = request.status !== "closed";
  $("#modal-root").innerHTML = `<div class="modal-backdrop" id="drawer-backdrop"><section class="detail-drawer" role="dialog" aria-modal="true" aria-label="Request details"><div class="drawer-head"><div><small>${escapeHtml(request.id)} · ${escapeHtml(getStatusLabel(request.status).toUpperCase())}</small><strong>${escapeHtml(request.title)}</strong></div><button class="close-button" id="close-drawer" aria-label="Close details">×</button></div><div class="drawer-content">
    <div class="detail-card"><h3>Classification <span class="badge badge-${escapeHtml(request.classification)}">${escapeHtml(titleCase(request.classification))}</span></h3><div class="classification-row"><span class="confidence">Confidence ${Math.round(request.confidence * 100)}% · provisional and revisable</span></div><p class="rationale">${escapeHtml(request.rationale)}</p></div>
    ${questionHTML}${conflictHTML}${investigationHTML}${prdHTML}${prdHistoryHTML}${classificationHistoryHTML}${ticketsHTML}
    <div class="detail-card"><h3>Conversation & shared context</h3><div class="conversation">${conversationHTML}</div>${replyAllowed ? `<form id="reply-form" class="reply-form"><textarea aria-label="Add information" placeholder="Add context, answer a question, or share new evidence…" required></textarea><button class="button button-soft" type="submit">Send</button></form>` : `<p class="small-muted">This request is closed. New input requires reopening.</p>`}<p class="small-muted">Avoid customer personal data. Replies can change the classification; previous messages remain in history.</p></div>
    <div class="action-row">${actions.join("")}</div>${historyHTML}
  </div></section></div>`;
  $("#close-drawer").addEventListener("click", closeDrawer);
  $("#drawer-backdrop").addEventListener("click", event => { if (event.target.id === "drawer-backdrop") closeDrawer(); });
  $("#reply-form")?.addEventListener("submit", onReply);
  document.querySelectorAll("[data-action]").forEach(button => button.addEventListener("click", () => onAction(button.dataset.action, request)));
  document.querySelectorAll(".conflict-form").forEach(form => form.addEventListener("submit", onResolveConflict));
  document.querySelectorAll(".ticket-status").forEach(select => select.addEventListener("change", onTicketChange));
}

async function onReply(event) {
  event.preventDefault();
  const text = event.currentTarget.querySelector("textarea").value.trim();
  if (!text) return;
  try {
    await api(`/api/requests/${state.selectedId}/reply`, { text });
    await refresh();
    toast("Context added. Classification and follow-up questions were reconsidered.");
  } catch (error) { toast(error.message); }
}

async function onAction(action, request) {
  let body = { action };
  if (action === "approve_prd" || action === "reject_prd") {
    body.action = "approve_prd";
    body.decision = action === "reject_prd" ? "reject" : "approve";
    body.note = action === "reject_prd" ? "Please address the listed open questions before approval." : "Reviewed and approved in the demo workspace.";
  }
  if (action === "confirm_success" || action === "confirm_failure") {
    body.action = "confirm_outcome";
    body.successful = action === "confirm_success";
  }
  if (action === "escalate") {
    toast("This case is already awaiting human review. Review the evidence and decide the next safe step.");
    return;
  }
  try {
    await api(`/api/requests/${request.id}/action`, body);
    await refresh();
    toast(action === "run_tests" ? (request.kind === "failed-resolution" ? "Tests failed. The proposed change was rejected and escalated." : "Sandbox tests passed. Human review is still required.") : "Workflow updated and recorded in the audit history.");
  } catch (error) { toast(error.message); }
}

async function onResolveConflict(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const resolution = form.querySelector("textarea").value.trim();
  try {
    await api(`/api/requests/${state.selectedId}/action`, { action: "resolve_conflict", conflictId: form.dataset.conflict, resolution });
    await refresh();
    toast("Resolution recorded. Earlier stakeholder input remains in the audit.");
  } catch (error) { toast(error.message); }
}

async function onTicketChange(event) {
  try {
    await api(`/api/requests/${state.selectedId}/action`, { action: "set_ticket_status", ticketId: event.currentTarget.dataset.ticket, status: event.currentTarget.value });
    await refresh();
    toast("Ticket status updated.");
  } catch (error) { toast(error.message); }
}

function showNewRequest(initial = "", scenario = "") {
  $("#modal-root").innerHTML = `<div class="modal-backdrop" id="form-backdrop"><form class="modal-form" id="new-request-form"><div class="eyebrow">${scenario ? `DEMO SCENARIO ${scenario}` : "NEW WORK ITEM"}</div><h2>Tell us what’s going on.</h2><p>Start in your own words. Orbit will assess what is missing and ask follow-up questions before suggesting action.</p><label for="request-description">Problem or request</label><textarea id="request-description" minlength="8" required placeholder="What happened? Who is affected? What were you expecting?">${escapeHtml(initial)}</textarea><div class="modal-actions"><button type="button" class="button button-outline" id="cancel-create">Cancel</button><button class="button button-dark" type="submit">Start investigation →</button></div></form></div>`;
  $("#request-description").focus();
  $("#cancel-create").addEventListener("click", closeDrawer);
  $("#form-backdrop").addEventListener("click", event => { if (event.target.id === "form-backdrop") closeDrawer(); });
  $("#new-request-form").addEventListener("submit", async event => {
    event.preventDefault();
    const description = $("#request-description").value.trim();
    try {
      const { request } = await api("/api/requests", { description, demoScenario: scenario === "05" ? "failed" : undefined });
      if (scenario === "04") {
        await api(`/api/requests/${request.id}/reply`, { text: "Stakeholder conflict: a second stakeholder says reports must exclude accounts with pending adjustments, while the initial request expects all assigned accounts to be included." });
      }
      closeDrawer();
      await refresh(false);
      openDrawer(request.id);
    } catch (error) { toast(error.message); }
  });
}

async function scenarioClick(name) {
  const index = { bug: "01", productivity: "02", calling: "03", conflict: "04", failed: "05" }[name];
  if (!SCENARIOS[name]) return;
  showNewRequest(SCENARIOS[name], index);
}

function switchView(view) {
  state.view = view;
  document.querySelectorAll(".view").forEach(item => item.classList.add("hidden"));
  $(`#${view}-view`).classList.remove("hidden");
  document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.view === view));
  $("#breadcrumb").textContent = ({ inbox: "Request inbox", knowledge: "Knowledge", activity: "Activity & audit" })[view];
}

function showRoleMenu() {
  document.querySelector(".role-menu")?.remove();
  const menu = document.createElement("div");
  menu.className = "role-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = Object.entries(ROLE_NAMES).map(([role, name]) => `<button role="menuitem" data-role="${role}">${name}${state.role === role ? " ✓" : ""}</button>`).join("");
  document.body.appendChild(menu);
  menu.querySelectorAll("[data-role]").forEach(button => button.addEventListener("click", () => {
    state.role = button.dataset.role;
    state.actor = `${ROLE_NAMES[state.role]} Demo`;
    localStorage.setItem("orbit-role", state.role);
    localStorage.setItem("orbit-actor", state.actor);
    menu.remove();
    render();
    if (state.selectedId) renderDrawer(getSelected());
    toast(`Role switched to ${ROLE_NAMES[state.role]}. Server-side role checks still apply.`);
  }));
}

document.querySelectorAll(".nav-item").forEach(button => button.addEventListener("click", () => switchView(button.dataset.view)));
$("#new-request").addEventListener("click", () => showNewRequest());
$("#empty-new").addEventListener("click", () => showNewRequest());
$("#refresh").addEventListener("click", () => refresh());
$("#role-toggle").addEventListener("click", showRoleMenu);
$("#learn-more").addEventListener("click", () => switchView("knowledge"));
$("#filter-button").addEventListener("click", () => {
  const options = ["all", "open", "bug", "feature", "enhancement", "configuration"];
  const current = options.indexOf(state.filter);
  state.filter = options[(current + 1) % options.length];
  $("#filter-button").innerHTML = `${state.filter === "all" ? "All requests" : titleCase(state.filter)} <span>⌄</span>`;
  render();
});
document.querySelectorAll("[data-scenario]").forEach(button => button.addEventListener("click", () => scenarioClick(button.dataset.scenario)));
$("#request-list").addEventListener("click", event => {
  const row = event.target.closest("[data-id]");
  if (row) openDrawer(row.dataset.id);
});
$("#request-list").addEventListener("keydown", event => {
  const row = event.target.closest("[data-id]");
  if (row && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openDrawer(row.dataset.id); }
});
$("#global-audit").addEventListener("click", event => {
  const link = event.target.closest("[data-open]");
  if (link) { event.preventDefault(); switchView("inbox"); openDrawer(link.dataset.open); }
});
document.addEventListener("keydown", event => { if (event.key === "Escape") closeDrawer(); });
refresh(false);
