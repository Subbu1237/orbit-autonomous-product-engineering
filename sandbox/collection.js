const fixtureRows = [
  { account: "A", amount: 120, assigned: true, adjustment: "clear" },
  { account: "B", amount: 34, assigned: true, adjustment: "pending" },
  { account: "C", amount: 40, assigned: false, adjustment: "clear" }
];

function sum(rows) {
  return rows.reduce((total, row) => total + row.amount, 0);
}

function calculateLegacyTotal(rows) {
  return sum(rows.filter(row => row.assigned));
}

function calculateCorrectedTotal(rows) {
  return sum(rows.filter(row => row.assigned && row.adjustment !== "pending"));
}

function inspectFixture() {
  return {
    expected: 120,
    actual: calculateLegacyTotal(fixtureRows),
    rowCount: fixtureRows.length,
    source: "sandbox/collection.js"
  };
}

function runCandidateTests(strategy) {
  const candidate = strategy === "incomplete" ? calculateLegacyTotal : calculateCorrectedTotal;
  const cases = [
    { name: "exclude_pending_adjustments", rows: fixtureRows, expected: 120 },
    { name: "ignore_unassigned_accounts", rows: [fixtureRows[0], fixtureRows[2]], expected: 120 },
    { name: "empty_population_returns_zero", rows: [], expected: 0 }
  ].map(item => {
    const actual = candidate(item.rows);
    const passed = actual === item.expected;
    return {
      name: item.name,
      result: passed ? "passed" : "failed",
      detail: passed
        ? `Expected ${item.expected}; received ${actual}.`
        : `Expected ${item.expected}; received ${actual}. The candidate does not satisfy this fixture.`
    };
  });
  return { passed: cases.every(item => item.result === "passed"), cases };
}

module.exports = { inspectFixture, runCandidateTests };
