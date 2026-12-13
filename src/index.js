import ResolverModule from '@forge/resolver';
import {
  getIssueReport,
  getProjectDashboard,
  listReleaseBlockers,
  postReadinessComment
} from './services/shipgate.js';
import { ShipGateError, toErrorPayload } from './lib/validate.js';

const Resolver = ResolverModule.default || ResolverModule;
const resolver = new Resolver();

function issueKeyFromContext(context) {
  return (
    context?.extension?.issue?.key ||
    context?.extension?.issue?.id ||
    context?.issue?.key ||
    context?.issueKey ||
    null
  );
}

function projectKeyFromContext(context) {
  return (
    context?.extension?.project?.key ||
    context?.extension?.project?.id ||
    context?.project?.key ||
    null
  );
}

resolver.define('getReadiness', async ({ payload, context }) => {
  const issueKey = payload?.issueKey || issueKeyFromContext(context);
  if (!issueKey) return toErrorPayload(new ShipGateError('missing_issue_key', 'Open ShipGate on a Jira issue to see its readiness score.'));
  try {
    const { issue, report } = await getIssueReport(issueKey);
    return { issue, report };
  } catch (error) {
    return toErrorPayload(error);
  }
});

resolver.define('getDashboard', async ({ payload, context }) => {
  const projectKey = payload?.projectKey || projectKeyFromContext(context);
  if (!projectKey) return toErrorPayload(new ShipGateError('missing_project_key', 'Open ShipGate from a Jira project page.'));
  try {
    return await getProjectDashboard(projectKey);
  } catch (error) {
    return toErrorPayload(error);
  }
});

resolver.define('postReadinessComment', async ({ payload, context }) => {
  const issueKey = payload?.issueKey || issueKeyFromContext(context);
  if (!issueKey) return toErrorPayload(new ShipGateError('missing_issue_key', 'Open ShipGate on a Jira issue first.'));
  try {
    return await postReadinessComment(issueKey);
  } catch (error) {
    return toErrorPayload(error);
  }
});

export const handler = resolver.getDefinitions();

// Rovo agent and MCP actions. Each returns plain text with cited evidence so
// agents can quote the reasoning instead of inventing it.

async function actionText(run) {
  try {
    return await run();
  } catch (error) {
    const payload = toErrorPayload(error);
    return `ShipGate could not complete this check. ${payload.error}`;
  }
}

export async function checkIssueReadiness(payload) {
  return actionText(async () => {
    const { text } = await getIssueReport(payload?.issueKey);
    return text;
  });
}

export async function explainScore(payload) {
  return actionText(async () => {
  const { report, text } = await getIssueReport(payload?.issueKey);
  const weakest = [...report.checks]
    .sort((a, b) => (a.points / a.maxPoints) - (b.points / b.maxPoints))
    .slice(0, 3)
    .map((check) => `${check.label} ${check.points}/${check.maxPoints}`)
    .join(', ');
  return `${text}\n\nWeakest areas: ${weakest}. ` +
    'The score is deterministic: eight weighted checks, an open blocker gate at 49, ' +
    'and a missing acceptance criteria gate at 69. Same issue data, same score. ' +
    `Confidence ${report.confidence}: ${report.confidenceReason}`;
  });
}

export async function releaseBlockers(payload) {
  return actionText(() => listReleaseBlockers(payload?.projectKey));
}
