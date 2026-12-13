// Dashboard ranking and report fingerprinting. Pure and unit tested.

const PRIORITY_WEIGHT = [
  [/highest|critical|blocker/i, 12],
  [/high/i, 8],
  [/medium|normal/i, 4],
  [/low/i, 1],
  [/lowest|trivial/i, 0]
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
    const due = new Date(row.dueDate);
    if (!Number.isNaN(due.getTime()) && due < now) score -= 10;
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
    ? scores[Math.floor((scores.length - 1) / 2)]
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
    score: report.score,
    verdict: report.verdict,
    checks: report.checks.map((check) => [check.id, check.points]),
    blockers: report.blockers,
    missing: report.missing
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
  const marker = `${COMMENT_MARKER}: ${fingerprint}`;
  return (comments || []).find((comment) =>
    String(comment.bodyText || comment.body || '').includes(marker)
  ) || null;
}
