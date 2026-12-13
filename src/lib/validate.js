// Input validation shared by resolvers, Rovo actions and MCP tools.
// Keys are validated before any network call so malformed agent input fails
// fast with a clear message instead of a confusing Jira 404.

export const LIMITS = Object.freeze({
  comments: 200,
  commentPageSize: 50,
  dashboardIssues: 100,
  searchPageSize: 50,
  confluencePages: 5,
  remoteLinks: 50,
  textExcerpt: 140
});

const ISSUE_KEY = /^[A-Z][A-Z0-9]{1,9}-\d{1,9}$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;

export class ShipGateError extends Error {
  constructor(code, message, status = null) {
    super(message);
    this.name = 'ShipGateError';
    this.code = code;
    this.status = status;
  }
}

export function validateIssueKey(value) {
  const key = String(value ?? '').trim().toUpperCase();
  if (!key) {
    throw new ShipGateError('missing_issue_key', 'Provide a Jira issue key such as PROJ-123.');
  }
  if (/^\d+$/.test(key)) return key; // numeric issue id from product context
  if (!ISSUE_KEY.test(key)) {
    throw new ShipGateError(
      'invalid_issue_key',
      `"${String(value).slice(0, 40)}" is not a valid Jira issue key. Use the form PROJ-123.`
    );
  }
  return key;
}

export function validateProjectKey(value) {
  const key = String(value ?? '').trim().toUpperCase();
  if (!key) {
    throw new ShipGateError('missing_project_key', 'Provide a Jira project key such as PROJ.');
  }
  if (!PROJECT_KEY.test(key)) {
    throw new ShipGateError(
      'invalid_project_key',
      `"${String(value).slice(0, 40)}" is not a valid Jira project key. Use letters and digits only, for example PROJ.`
    );
  }
  return key;
}

// Map an upstream HTTP status to a message a user or agent can act on.
// Never echoes upstream bodies, which can contain internal detail.
export function upstreamError(service, status, subject) {
  if (status === 400) {
    return new ShipGateError('bad_request', `${service} rejected the request for ${subject}. Check the key and try again.`, status);
  }
  if (status === 401) {
    return new ShipGateError('unauthenticated', `${service} could not authenticate the viewing user. Sign in again and retry.`, status);
  }
  if (status === 403) {
    return new ShipGateError('forbidden', `The viewing user does not have permission to access ${subject} in ${service}. ShipGate only sees what the viewing user can see.`, status);
  }
  if (status === 404) {
    return new ShipGateError('not_found', `${subject} was not found in ${service}, or the viewing user cannot see it.`, status);
  }
  if (status === 429) {
    return new ShipGateError('rate_limited', `${service} rate limited the request. Wait a minute and try again.`, status);
  }
  if (status >= 500) {
    return new ShipGateError('upstream_unavailable', `${service} returned a server error (${status}). Try again shortly.`, status);
  }
  return new ShipGateError('upstream_error', `${service} request failed with status ${status}.`, status);
}

export function isRetryableStatus(status) {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

export function toErrorPayload(error) {
  if (error instanceof ShipGateError) {
    return { error: error.message, errorCode: error.code };
  }
  return {
    error: 'ShipGate hit an unexpected error. Try again, and check the issue still exists.',
    errorCode: 'unexpected'
  };
}
