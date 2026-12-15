import api, { route } from '@forge/api';
import { evaluateIssue, formatReport } from '../lib/scoring.js';
import {
  normalizeIssue,
  confluencePageIdFromUrl,
  stripHtml,
  textToAdf,
  adfToText
} from '../lib/normalize.js';
import {
  LIMITS,
  ShipGateError,
  isRetryableStatus,
  upstreamError,
  validateIssueKey,
  validateProjectKey
} from '../lib/validate.js';
import {
  COMMENT_MARKER,
  findExistingReportComment,
  rankRows,
  reportFingerprint,
  summarizeRows
} from '../lib/ranking.js';

const ISSUE_FIELDS = [
  'summary', 'description', 'status', 'assignee', 'reporter', 'priority',
  'duedate', 'created', 'updated', 'labels', 'issuelinks'
].join(',');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Bounded retry for transient upstream failures only. Auth and permission
// failures are never retried, and total attempts stay small so a panel load
// cannot hammer Jira.
export async function requestWithRetry(makeRequest, service, subject, options = {}) {
  // Mutations pass retry false: a comment POST that Jira
  // accepted but whose response was lost must never be sent
  // again, or the thread gets the same report twice.
  const maxAttempts = options.retry === false ? 1 : 3;
  let lastStatus = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let response;
    try {
      response = await makeRequest();
    } catch {
      if (attempt === maxAttempts - 1) {
        throw new ShipGateError(
          'network_error',
          `${service} could not be reached. Check the connection and try again.`
        );
      }
      await sleep(250 * (attempt + 1));
      continue;
    }
    if (response.ok) return response;
    lastStatus = response.status;
    if (!isRetryableStatus(response.status) || attempt === maxAttempts - 1) break;
    const retryAfter = Number(response.headers?.get?.('retry-after'));
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryAfter * 1000, 3000)
      : 400 * (attempt + 1));
  }
  throw upstreamError(service, lastStatus, subject);
}

async function jiraJson(path, subject) {
  const response = await requestWithRetry(
    () => api.asUser().requestJira(path, { headers: { Accept: 'application/json' } }),
    'Jira',
    subject
  );
  return response.json();
}

// Comments paginate newest first up to a cap, so recent
// decisions, risks and the existing report marker are the
// ones scored and matched. Truncation is reported instead of
// silently scoring partial discussion.
async function fetchComments(issueKey, warnings) {
  const comments = [];
  let startAt = 0;
  let total = Infinity;
  try {
    while (comments.length < Math.min(total, LIMITS.comments)) {
      const data = await jiraJson(
        route`/rest/api/3/issue/${issueKey}/comment?startAt=${startAt}&maxResults=${LIMITS.commentPageSize}&orderBy=-created`,
        `comments on ${issueKey}`
      );
      const page = data.comments || [];
      total = typeof data.total === 'number' ? data.total : page.length;
      comments.push(...page);
      if (!page.length) break;
      startAt += page.length;
    }
  } catch (error) {
    warnings.push(`Comments could not be read (${error.code || 'error'}). Decision history may be incomplete.`);
    return comments;
  }
  if (total > comments.length) {
    warnings.push(`Only the newest ${comments.length} of ${total} comments were scored.`);
  }
  return comments;
}

async function fetchRemoteLinks(issueKey, warnings) {
  try {
    const data = await jiraJson(
      route`/rest/api/3/issue/${issueKey}/remotelink`,
      `links on ${issueKey}`
    );
    return (Array.isArray(data) ? data : []).map((link) => ({
      title: link.object?.title || '',
      url: link.object?.url || '',
      relationship: link.relationship || ''
    })).filter((link) => link.url).slice(0, LIMITS.remoteLinks);
  } catch (error) {
    warnings.push(`Remote links could not be read (${error.code || 'error'}). Linked evidence may be incomplete.`);
    return [];
  }
}

async function fetchConfluencePage(pageId) {
  const response = await requestWithRetry(
    () => api.asUser().requestConfluence(
      route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
      { headers: { Accept: 'application/json' } }
    ),
    'Confluence',
    `Confluence page ${pageId}`
  );
  const page = await response.json();
  return {
    id: page.id,
    title: page.title || `Confluence page ${pageId}`,
    space: page.spaceId || '',
    version: page.version?.number || null,
    excerpt: stripHtml(page.body?.storage?.value || page.body?.value || '').slice(0, 2000)
  };
}

async function fetchConfluencePages(remoteLinks, descriptionText, warnings) {
  const urls = remoteLinks.map((link) => link.url);
  const inDescription = (descriptionText || '').match(/https?:\/\/[^\s)]+/g) || [];
  const pageIds = [...new Set(
    [...urls, ...inDescription].map(confluencePageIdFromUrl).filter(Boolean)
  )].slice(0, LIMITS.confluencePages);
  const settled = await Promise.allSettled(pageIds.map(fetchConfluencePage));
  const pages = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') pages.push(result.value);
    else warnings.push(`Confluence page ${pageIds[index]} could not be read (${result.reason?.code || 'error'}).`);
  });
  return pages;
}

export async function getIssueReport(issueKey) {
  const key = validateIssueKey(issueKey);
  const warnings = [];
  const raw = await jiraJson(
    route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS}`,
    `issue ${key}`
  );
  const [comments, remoteLinks] = await Promise.all([
    fetchComments(raw.key, warnings),
    fetchRemoteLinks(raw.key, warnings)
  ]);
  const preliminary = normalizeIssue(raw, { comments, remoteLinks });
  const confluencePages = await fetchConfluencePages(remoteLinks, preliminary.description, warnings);
  const issue = normalizeIssue(raw, { comments, remoteLinks, confluencePages });
  const report = evaluateIssue(issue);
  report.warnings = warnings;
  if (warnings.length && report.confidence === 'high') report.confidence = 'medium';
  const text = formatReport(report) +
    (warnings.length ? `\n\nEvidence warnings:\n${warnings.map((w) => `- ${w}`).join('\n')}` : '');
  return { issue, report, text, warnings, rawComments: comments };
}

async function searchPage(jql, pageToken, startAt) {
  // Enhanced JQL search first, classic search as fallback for older sites.
  try {
    const body = {
      jql,
      maxResults: LIMITS.searchPageSize,
      fields: ISSUE_FIELDS.split(',')
    };
    if (pageToken) body.nextPageToken = pageToken;
    const response = await requestWithRetry(
      () => api.asUser().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }),
      'Jira',
      'project search'
    );
    const data = await response.json();
    return {
      issues: data.issues || [],
      nextPageToken: data.nextPageToken || null,
      total: typeof data.total === 'number' ? data.total : null,
      classic: false
    };
  } catch (error) {
    if (error.code !== 'not_found' && error.code !== 'bad_request') throw error;
  }
  const response = await requestWithRetry(
    () => api.asUser().requestJira(
      route`/rest/api/3/search?jql=${jql}&startAt=${startAt}&maxResults=${LIMITS.searchPageSize}&fields=${ISSUE_FIELDS}`,
      { headers: { Accept: 'application/json' } }
    ),
    'Jira',
    'project search'
  );
  const data = await response.json();
  const issues = data.issues || [];
  return {
    issues,
    nextPageToken: null,
    total: typeof data.total === 'number' ? data.total : null,
    classic: true,
    hasMore: startAt + issues.length < (data.total ?? 0)
  };
}

async function searchIssues(jql) {
  const issues = [];
  let pageToken = null;
  let startAt = 0;
  let total = null;
  let truncated = false;
  while (issues.length < LIMITS.dashboardIssues) {
    const page = await searchPage(jql, pageToken, startAt);
    issues.push(...page.issues);
    total = page.total;
    if (!page.issues.length) break;
    if (page.classic) {
      startAt += page.issues.length;
      if (!page.hasMore) break;
    } else {
      pageToken = page.nextPageToken;
      if (!pageToken) break;
    }
    if (issues.length >= LIMITS.dashboardIssues) truncated = true;
  }
  return { issues: issues.slice(0, LIMITS.dashboardIssues), total, truncated };
}

export async function getProjectDashboard(projectKey) {
  const key = validateProjectKey(projectKey);
  const now = new Date();
  const { issues: rawIssues, total, truncated } = await searchIssues(
    `project = ${key} AND statusCategory != Done ORDER BY priority DESC, updated DESC`
  );
  const rows = rawIssues.map((raw) => {
    const issue = normalizeIssue(raw);
    const report = evaluateIssue(issue, now);
    const staleDays = issue.updated
      ? Math.floor((now - new Date(issue.updated)) / 86400000)
      : null;
    return {
      key: report.key,
      summary: report.summary,
      status: report.status,
      assignee: issue.assignee,
      priority: issue.priority,
      dueDate: issue.dueDate,
      overdue: Boolean(issue.dueDate && String(issue.dueDate).slice(0, 10) < now.toISOString().slice(0, 10) && !issue.done),
      staleDays,
      score: report.score,
      verdict: report.verdict,
      blockers: report.blockers,
      missing: report.missing,
      topRisk: report.risks[0] || '',
      nextAction: report.nextActions[0] || ''
    };
  });
  const ranked = rankRows(rows, now);
  const summary = summarizeRows(ranked);
  return {
    projectKey: key,
    ...summary,
    totalOpen: total,
    truncated,
    rows: ranked,
    note: 'Dashboard scores use issue fields and links for speed, ranked fix first by score, blockers, overdue dates, priority and ownership. Open an issue panel for full comment and Confluence evidence.' +
      (truncated ? ` Showing the first ${LIMITS.dashboardIssues} open issues.` : '')
  };
}

export async function listReleaseBlockers(projectKey) {
  const dashboard = await getProjectDashboard(projectKey);
  const blocked = dashboard.rows.filter(
    (row) => row.blockers.length > 0 || row.verdict === 'Not ready'
  );
  if (!blocked.length) {
    return `ShipGate found no release blockers in project ${dashboard.projectKey}. ` +
      `${dashboard.total} open issues checked, average readiness ${dashboard.average}/100.`;
  }
  const lines = [
    `ShipGate release blockers for project ${dashboard.projectKey} ` +
      `(${blocked.length} of ${dashboard.total} open issues, average readiness ${dashboard.average}/100, fix first order):`
  ];
  for (const row of blocked) {
    lines.push(
      `- #${row.rank} ${row.key} ${row.summary} [${row.status}] score ${row.score}/100 ${row.verdict}` +
      (row.blockers.length ? `; blocked by ${row.blockers.join(', ')}` : '') +
      (row.missing.length ? `; missing ${row.missing.join(', ')}` : '') +
      (row.nextAction ? `; next: ${row.nextAction}` : '')
    );
  }
  return lines.join('\n');
}

// Idempotent: the comment carries a fingerprint of the scored state.
// Reposting while nothing material changed returns the existing comment
// instead of spamming the thread. A changed score posts a fresh report.
export async function postReadinessComment(issueKey) {
  const { report, text, rawComments } = await getIssueReport(issueKey);
  const fingerprint = reportFingerprint(report);
  const existing = findExistingReportComment(
    (rawComments || []).map((comment) => ({
      id: comment.id,
      bodyText: adfToText(comment.body)
    })),
    fingerprint
  );
  if (existing) {
    return {
      issueKey: report.key,
      commentId: existing.id,
      score: report.score,
      verdict: report.verdict,
      alreadyPosted: true
    };
  }
  const body = `${text}\n\n${COMMENT_MARKER}: ${fingerprint}`;
  const response = await requestWithRetry(
    () => api.asUser().requestJira(
      route`/rest/api/3/issue/${report.key}/comment`,
      {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: textToAdf(body) })
      }
    ),
    'Jira',
    `comment on ${report.key}`,
    { retry: false }
  );
  const comment = await response.json();
  return {
    issueKey: report.key,
    commentId: comment.id,
    score: report.score,
    verdict: report.verdict,
    alreadyPosted: false
  };
}
