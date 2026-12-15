// Deterministic, explainable readiness scoring. No model calls, no randomness:
// the same issue data always produces the same score, and every point cites
// the field or comment it came from.

const RISK_WORDS = [
  'risk', 'blocked', 'blocker', 'waiting', 'depends', 'dependency', 'unknown',
  'unclear', 'tbd', 'todo', 'later', 'maybe', 'concern', 'delay', 'overdue',
  'missing', 'no access', 'cannot', "can't", 'fail', 'error', 'outage'
];

const DECISION_WORDS = [
  'decided', 'decision', 'agreed', 'confirmed', 'approved', 'go with',
  'final', 'resolved', 'signed off', 'acceptance criteria'
];

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function containsAny(haystack, words) {
  const lower = haystack.toLowerCase();
  return words.filter((word) => lower.includes(word));
}

// Risk language only counts when it is not negated or resolved in the same
// sentence, so "no risk remains" and "blocker resolved" do not raise alarms.
const NEGATED_RISK = /\b(no|not|never|without)\b[^.]{0,30}\b(risk|blocker|blocked|concern|delay|missing)\b|\b(risk|blocker|concern|delay)\b[^.]{0,30}\b(resolved|cleared|gone|removed|closed)\b/i;

export function riskWordsIn(body) {
  const sentences = String(body || '').split(/(?<=[.!?])\s+|;\s*|,\s+but\s+/i);
  const hits = new Set();
  for (const sentence of sentences) {
    if (NEGATED_RISK.test(sentence)) continue;
    for (const word of containsAny(sentence, RISK_WORDS)) hits.add(word);
  }
  return [...hits];
}

function checkStatus(points, maxPoints) {
  if (points === maxPoints) return 'pass';
  if (points === 0) return 'fail';
  return 'warn';
}

function excerpt(value, limit = 140) {
  const clean = text(value).replace(/\s+/g, ' ');
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

export function extractAcceptanceCriteria(description) {
  const body = text(description);
  if (!body) return { found: false, items: [], evidence: '' };
  const lines = body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  // A heading line, not a sentence that merely mentions the
  // phrase: "Acceptance criteria are not defined" is the
  // opposite of criteria and must not bypass the gate.
  const headingIndex = lines.findIndex((line) =>
    /^#{0,6}\s*(acceptance criteria|definition of done|done when|success criteria)\s*:?$/i.test(line)
  );
  const givenWhenThen = lines.filter((line) => /^(given|when|then)\b/i.test(line));
  const givenClauses = body.match(/Given [^.]+\./gi) || [];
  const checklist = lines.filter((line) => /^[-*\u2022]\s+/.test(line) || /^\d+[.)]\s+/.test(line));

  let items = [];
  if (headingIndex >= 0) {
    // Stop at the next section heading so unrelated sections
    // cannot inflate the criteria count.
    for (const line of lines.slice(headingIndex + 1)) {
      if (/^#{1,6}\s+/.test(line) || /^[A-Z][A-Za-z ]{2,30}:$/.test(line)) break;
      items.push(line);
    }
    if (items.length < 2 && givenClauses.length >= 2) items = givenClauses;
  } else if (givenWhenThen.length >= 2) {
    items = givenWhenThen;
  } else if (givenClauses.length >= 2) {
    items = givenClauses;
  }
  const found = (headingIndex >= 0 && items.length > 0) ||
    givenWhenThen.length >= 2 || givenClauses.length >= 2;
  return {
    found,
    items: items.slice(0, 8),
    checklistCount: checklist.length,
    evidence: found
      ? excerpt(headingIndex >= 0 ? lines[headingIndex] : givenWhenThen[0])
      : ''
  };
}
function daysBetween(fromIso, toDate) {
  const from = new Date(fromIso);
  if (Number.isNaN(from.getTime())) return null;
  return Math.floor((toDate.getTime() - from.getTime()) / 86400000);
}

/**
 * Evaluate a normalized issue.
 * @param {object} issue Normalized issue from normalizeIssue.
 * @param {Date} [now] Injectable clock for tests.
 */
export function evaluateIssue(input, now = new Date()) {
  const issue = input && typeof input === 'object' ? input : {};
  const checks = [];
  const risks = [];
  const blockers = [];
  const missing = [];
  const nextActions = [];

  const add = (id, label, points, maxPoints, evidence, detail) => {
    checks.push({ id, label, points, maxPoints, status: checkStatus(points, maxPoints), evidence, detail });
  };

  // 1. Description clarity, 15 points.
  const description = text(issue.description);
  const words = description ? description.split(/\s+/).length : 0;
  const structureSignals = ['problem', 'user', 'scope', 'outcome', 'goal', 'background', 'context']
    .filter((word) => description.toLowerCase().includes(word));
  if (words >= 60 && structureSignals.length >= 2) {
    add('description', 'Description clarity', 15, 15,
      `Description field, ${words} words, covers ${structureSignals.slice(0, 3).join(', ')}`,
      'Detailed description present.');
  } else if (words >= 60) {
    add('description', 'Description clarity', 12, 15,
      `Description field, ${words} words`,
      'Long description, but problem, users, scope or outcome are not named.');
    nextActions.push('Name the problem, affected users, scope and expected outcome in the description.');
  } else if (words >= 25) {
    add('description', 'Description clarity', 10, 15,
      `Description field, ${words} words`, 'Description is brief. Add context, scope and out of scope notes.');
    missing.push(' fuller description with context and scope'.trim());
    nextActions.push('Expand the description with context, scope and out of scope notes.');
  } else if (words > 0) {
    add('description', 'Description clarity', 5, 15,
      `Description field: "${excerpt(description, 90)}"`, 'Description is too thin to start work safely.');
    missing.push('usable description');
    nextActions.push('Write a proper description: problem, users affected and expected outcome.');
  } else {
    add('description', 'Description clarity', 0, 15,
      'Description field is empty', 'No description at all.');
    missing.push('description');
    nextActions.push('Add a description before anyone starts this work.');
  }

  // 2. Acceptance criteria, 20 points.
  const criteria = extractAcceptanceCriteria(description);
  const testable = criteria.items.filter((item) =>
    /given|when|then|must|should|shows|returns|arrives|within|exactly/i.test(item)).length;
  if (criteria.found && criteria.items.length >= 2 && testable >= 1) {
    add('criteria', 'Acceptance criteria', 20, 20,
      `Description field: "${criteria.evidence}" with ${criteria.items.length} criteria lines`,
      'Testable acceptance criteria present.');
  } else if (criteria.found && criteria.items.length >= 2) {
    add('criteria', 'Acceptance criteria', 15, 20,
      `Description field: "${criteria.evidence}" with ${criteria.items.length} criteria lines`,
      'Criteria exist but none reads as testable. Add Given When Then wording.');
    nextActions.push('Rewrite criteria so each one can pass or fail a test.');
  } else if (criteria.found) {
    add('criteria', 'Acceptance criteria', 12, 20,
      `Description field: "${criteria.evidence}"`,
      'Acceptance criteria heading exists but criteria are thin.');
    missing.push('specific acceptance criteria');
    nextActions.push('List at least two testable acceptance criteria.');
  } else {
    add('criteria', 'Acceptance criteria', 0, 20,
      'No acceptance criteria heading or Given When Then lines in the description',
      'Nobody can prove when this is done.');
    missing.push('acceptance criteria');
    nextActions.push('Add acceptance criteria, ideally Given When Then lines.');
  }

  // 3. Ownership, 10 points.
  if (issue.assignee) {
    add('owner', 'Ownership', 10, 10,
      `Assignee field: ${issue.assignee}`, 'A named owner is accountable.');
  } else {
    add('owner', 'Ownership', 0, 10,
      'Assignee field is empty', 'Unassigned work stalls silently.');
    missing.push('assignee');
    nextActions.push('Assign an owner.');
    risks.push('No assignee, so nobody is accountable for progress.');
  }

  // 4. Priority and due date, 10 points.
  let planning = 0;
  const planningEvidence = [];
  if (issue.priority) {
    planning += 5;
    planningEvidence.push(`Priority field: ${issue.priority}`);
  } else {
    missing.push('priority');
    nextActions.push('Set a priority.');
  }
  const dueDateValid = Boolean(issue.dueDate) &&
    !Number.isNaN(new Date(issue.dueDate).getTime());
  if (dueDateValid) {
    planning += 5;
    planningEvidence.push(`Due date field: ${issue.dueDate}`);
    const overdueDays = daysBetween(issue.dueDate, now);
    if (overdueDays !== null && overdueDays > 0 && !issue.done) {
      risks.push(`Due date passed ${overdueDays} day${overdueDays === 1 ? '' : 's'} ago (${issue.dueDate}).`);
      nextActions.push('Reset the due date or explain the slip in a comment.');
    }
  } else {
    missing.push('due date');
    nextActions.push('Set a due date.');
  }
  add('planning', 'Priority and due date', planning, 10,
    planningEvidence.join('; ') || 'Priority and due date fields are empty',
    planning === 10 ? 'Planned with priority and date.' : 'Planning fields are incomplete.');

  // 5. Blockers and links, 15 points.
  const links = Array.isArray(issue.links) ? issue.links.filter((l) => l && typeof l === 'object') : [];
  const openBlockers = links.filter((link) => link.blocking && !link.done);
  const doneBlockers = links.filter((link) => link.blocking && link.done);
  for (const link of openBlockers) {
    blockers.push(`${link.key} ${link.summary || ''} (${link.status || 'status unknown'})`.trim());
  }
  if (openBlockers.length > 0) {
    add('blockers', 'Blockers cleared', 0, 15,
      `Linked issues: ${openBlockers.map((l) => `${l.key} blocks this, status ${l.status || 'unknown'}`).join('; ')}`,
      'Open blocking issues must finish first.');
    nextActions.push(`Resolve or replan around blocker ${openBlockers[0].key}.`);
  } else if (links.length > 0) {
    add('blockers', 'Blockers cleared', 15, 15,
      `Linked issues: ${links.map((l) => `${l.key} (${l.type}, ${l.status || 'unknown'})`).join('; ')}`,
      doneBlockers.length ? 'Previous blockers are done.' : 'Links exist and none block this work.');
  } else {
    add('blockers', 'Blockers cleared', 9, 15,
      'No linked issues on this issue',
      'No blockers recorded, but dependencies may be undocumented.');
    risks.push('No linked issues. Dependencies, if any, are undocumented.');
    nextActions.push('Link related issues or confirm there are no dependencies.');
  }

  // 6. Discussion and decisions, 10 points.
  const comments = Array.isArray(issue.comments) ? issue.comments.filter((c) => c && typeof c === 'object') : [];
  const decisionComments = comments.filter(
    (comment) => containsAny(comment.body || '', DECISION_WORDS).length > 0
  );
  const riskComments = comments
    .map((comment) => ({ comment, words: riskWordsIn(comment.body || '') }))
    .filter((entry) => entry.words.length > 0);
  if (decisionComments.length > 0) {
    const latest = decisionComments[decisionComments.length - 1];
    add('discussion', 'Decisions recorded', 10, 10,
      `Comment by ${latest.author || 'unknown'}: "${excerpt(latest.body, 110)}"`,
      'A decision is recorded in comments.');
  } else if (comments.length >= 2) {
    add('discussion', 'Decisions recorded', 6, 10,
      `${comments.length} comments, latest by ${comments[comments.length - 1].author || 'unknown'}`,
      'Discussion exists but no clear decision is recorded.');
    nextActions.push('Record the final decision in a comment.');
  } else if (comments.length === 1) {
    add('discussion', 'Decisions recorded', 3, 10,
      `One comment by ${comments[0].author || 'unknown'}: "${excerpt(comments[0].body, 110)}"`,
      'Only one comment. Open questions may be hiding.');
    nextActions.push('Ask reviewers to confirm open questions in comments.');
  } else {
    add('discussion', 'Decisions recorded', 0, 10,
      'No comments on this issue', 'No discussion or decision history.');
    missing.push('decision history in comments');
    nextActions.push('Record key decisions and open questions in comments.');
  }
  for (const { comment, words: hitWords } of riskComments.slice(-3)) {
    risks.push(
      `Comment by ${comment.author || 'unknown'} mentions ${hitWords.slice(0, 3).join(', ')}: "${excerpt(comment.body, 110)}"`
    );
  }

  // 7. Evidence links, 10 points.
  const confluence = Array.isArray(issue.confluencePages) ? issue.confluencePages.filter((pg) => pg && typeof pg === 'object') : [];
  const remoteLinks = Array.isArray(issue.remoteLinks) ? issue.remoteLinks.filter((l) => l && typeof l === 'object') : [];
  if (confluence.length > 0) {
    const withDecision = confluence.filter((page) =>
      containsAny(page.excerpt || '', DECISION_WORDS).length > 0);
    add('evidence', 'Linked evidence', 10, 10,
      `Confluence page: ${confluence.map((p) => p.title).join('; ')}` +
        (withDecision.length ? '; decision language found on the page' : ''),
      'Specification or decision page is linked and was read.');
  } else if (remoteLinks.length > 0) {
    add('evidence', 'Linked evidence', 7, 10,
      `Remote link: ${remoteLinks.map((l) => l.title || l.url).join('; ')}`,
      'External evidence is linked, but no Confluence page was read.');
  } else {
    add('evidence', 'Linked evidence', 0, 10,
      'No Confluence pages or remote links found',
      'No specification, design or decision document is linked.');
    missing.push('linked specification or evidence');
    nextActions.push('Link the Confluence specification or decision page.');
  }

  // 8. Status and freshness, 10 points.
  const staleDays = issue.updated ? daysBetween(issue.updated, now) : null;
  if (issue.done) {
    add('freshness', 'Status and freshness', 10, 10,
      `Status field: ${issue.status}`, 'Work is already done.');
  } else if (staleDays !== null && staleDays > 30) {
    add('freshness', 'Status and freshness', 2, 10,
      `Updated field: ${issue.updated}, ${staleDays} days ago; status ${issue.status || 'unknown'}`,
      'Issue has been untouched for over a month.');
    risks.push(`Not updated in ${staleDays} days. Context may be stale.`);
    nextActions.push('Confirm this issue is still valid and refresh it.');
  } else if (staleDays !== null && staleDays > 14) {
    add('freshness', 'Status and freshness', 6, 10,
      `Updated field: ${issue.updated}, ${staleDays} days ago; status ${issue.status || 'unknown'}`,
      'Issue is going stale.');
    risks.push(`Not updated in ${staleDays} days.`);
  } else if (staleDays === null) {
    add('freshness', 'Status and freshness', 6, 10,
      `Status field: ${issue.status || 'unknown'}; updated field missing or unreadable`,
      'Freshness cannot be proven from the updated field.');
    risks.push('Updated field is missing or unreadable, so freshness is unproven.');
  } else {
    add('freshness', 'Status and freshness', 10, 10,
      `Status field: ${issue.status || 'unknown'}; updated ${issue.updated}`,
      'Issue is current.');
  }

  let score = checks.reduce((sum, check) => sum + check.points, 0);
  const gates = [];
  if (openBlockers.length > 0 && score > 49) {
    score = 49;
    gates.push('Open blocker gate caps the score at 49 until blockers clear.');
  }
  if (!criteria.found && score > 69) {
    score = 69;
    gates.push('Missing acceptance criteria gate caps the score at 69.');
  }

  const verdict = score >= 80 ? 'Ready' : score >= 55 ? 'Caution' : 'Not ready';

  return {
    key: issue.key,
    summary: issue.summary,
    status: issue.status,
    score,
    verdict,
    checks,
    criteria: criteria.items,
    missing: [...new Set(missing)],
    risks: [...new Set(risks)],
    blockers,
    nextActions: [...new Set(nextActions)],
    gates,
    confidence: comments.length || confluence.length || remoteLinks.length ? 'high' : 'medium',
    confidenceReason: comments.length || confluence.length || remoteLinks.length
      ? 'Score used fields, discussion and linked evidence.'
      : 'Score used issue fields only. Comments or linked evidence would raise confidence.',
    rubricVersion: '1.1',
    evaluatedAt: now.toISOString()
  };
}

export function formatReport(report) {
  const lines = [
    `ShipGate readiness for ${report.key}: ${report.summary || ''}`.trim(),
    `Score: ${report.score}/100. Verdict: ${report.verdict}. Status: ${report.status || 'unknown'}. Confidence: ${report.confidence || 'medium'}.`,
    '',
    'Score breakdown with evidence:'
  ];
  for (const check of report.checks) {
    lines.push(`- ${check.label}: ${check.points}/${check.maxPoints}. Evidence: ${check.evidence}. ${check.detail}`);
  }
  if (report.gates.length) {
    lines.push('', 'Gates applied:', ...report.gates.map((gate) => `- ${gate}`));
  }
  if (report.blockers.length) {
    lines.push('', 'Blockers:', ...report.blockers.map((item) => `- ${item}`));
  }
  if (report.missing.length) {
    lines.push('', 'Missing:', ...report.missing.map((item) => `- ${item}`));
  }
  if (report.risks.length) {
    lines.push('', 'Risks:', ...report.risks.map((item) => `- ${item}`));
  }
  if (report.nextActions.length) {
    lines.push('', 'Next actions:', ...report.nextActions.map((item) => `- ${item}`));
  }
  return lines.join('\n');
}
