// Dashboard ranking and report fingerprinting. Pure and unit tested.

const PRIORITY_WEIGHT = [
  [/highest|critical|blocker/i, 12],
  [/high/i, 8],
  [/medium|normal/i, 4],
  [/lowest|trivial/i, 0],
  [/low/i, 1]
];

export function priorityWeight(priority) {
  if (!priority) return 2; // unknown priority still deserves attention
  for (const [pattern, weight] of PRIORITY_WEIGHT) {
    if (pattern.test(priority)) return weight;
  }
  return 2;
}

// Lower rank score means fix first. Readiness dominates, then open blockers,
// overdue dates, priority and staleness break ties in a documented order so
// two runs over the same data always produce the same queue.
export function rankScore(row, now = new Date()) {
  let score = row.score;
  score -= (row.blockers?.length || 0) * 15;
  if (row.dueDate) {
    // Date only due dates are overdue from the next day, not
    // from midnight at the start of the due day itself.
    const dueDay = String(row.dueDate).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dueDay)) {
      if (dueDay < now.toISOString().slice(0, 10)) score -= 10;
    } else {
      const due = new Date(row.dueDate);
      if (!Number.isNaN(due.getTime()) && due < now) score -= 10;
    }
  }
  score -= priorityWeight(row.priority);
  if (!row.assignee) score -= 5;
  if (row.staleDays !== null && row.staleDays !== undefined && row.staleDays > 30) score -= 5;
  return score;
}

export function rankRows(rows, now = new Date()) {
  return rows
    .map((row) => ({ ...row, rankScore: rankScore(row, now) }))
    .sort((a, b) =>
      a.rankScore - b.rankScore ||
      a.score - b.score ||
      String(a.key).localeCompare(String(b.key))
    )
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

export function summarizeRows(rows) {
  const counts = { Ready: 0, Caution: 0, 'Not ready': 0 };
  for (const row of rows) {
    if (counts[row.verdict] !== undefined) counts[row.verdict] += 1;
  }
  const scores = rows.map((row) => row.score).sort((a, b) => a - b);
  const average = scores.length
    ? Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length)
    : 0;
  const median = scores.length
    ? (scores.length % 2
      ? scores[Math.floor(scores.length / 2)]
      : (scores[scores.length / 2 - 1] + scores[scores.length / 2]) / 2)
    : 0;
  return {
    total: rows.length,
    average,
    median,
    lowest: scores.length ? scores[0] : 0,
    highest: scores.length ? scores[scores.length - 1] : 0,
    counts,
    blocked: rows.filter((row) => row.blockers?.length).length,
    unassigned: rows.filter((row) => !row.assignee).length,
    overdue: rows.filter((row) => row.overdue).length
  };
}

// Deterministic fingerprint of the scored state, used to make comment
// posting idempotent. FNV 1a over the stable report fields. Evaluated time
// is deliberately excluded so reposting unchanged work is a no op.
export function reportFingerprint(report) {
  const stable = JSON.stringify({
    key: report.key,
    summary: report.summary || '',
    status: report.status || '',
    score: report.score,
    verdict: report.verdict,
    checks: (report.checks || []).map((check) => [
      check.id, check.points, check.evidence || '', check.detail || ''
    ]),
    criteria: report.criteria || [],
    blockers: report.blockers || [],
    missing: report.missing || [],
    risks: report.risks || [],
    nextActions: report.nextActions || [],
    gates: report.gates || [],
    confidence: report.confidence || '',
    warnings: report.warnings || []
  });
  let hash = 0x811c9dc5;
  for (let index = 0; index < stable.length; index += 1) {
    hash ^= stable.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
export const COMMENT_MARKER = 'ShipGate report fingerprint';

export function findExistingReportComment(comments, fingerprint) {
  // Exact marker line only, so a comment merely quoting the
  // marker inside other text cannot suppress a fresh report.
  const marker = new RegExp(
    `^${COMMENT_MARKER}: ${String(fingerprint).replace(/[^a-z0-9]/gi, '')}$`, 'm'
  );
  return (comments || []).find((comment) =>
    comment && marker.test(String(comment.bodyText || comment.body || '').trim())
  ) || null;
}
