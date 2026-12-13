// Calibration anchors for the rubric. These labelled examples pin the score
// bands so a future rubric change that silently inflates or deflates scores
// fails tests instead of shipping. Bands were set by hand from the rubric
// intent: Ready means a team can start today, Caution means start with named
// gaps, Not ready means starting now wastes time.

const base = {
  status: 'To Do',
  done: false,
  assignee: 'Ada Lovelace',
  priority: 'High',
  dueDate: '2026-12-20',
  updated: '2026-12-12T09:00:00Z',
  links: [],
  comments: [],
  remoteLinks: [],
  confluencePages: []
};

const strongDescription = [
  'Problem: users who forget their password currently contact support and wait a day.',
  'This work adds a self service reset flow by email for all account types,',
  'scope includes expired link handling, rate limiting and audit logging so the',
  'support team can trace every reset request end to end safely.',
  'Acceptance criteria:',
  '- Given a registered email, when the user requests a reset, then a link arrives within one minute.',
  '- Given an expired link, when the user opens it, then a clear restart message shows.'
].join('\n');

export const CALIBRATION = [
  {
    name: 'exemplary issue',
    band: [95, 100],
    verdict: 'Ready',
    issue: {
      ...base,
      key: 'CAL-1',
      summary: 'Add password reset',
      description: strongDescription,
      links: [{ key: 'CAL-2', summary: 'Email service', status: 'Done', done: true, type: 'is blocked by', blocking: true }],
      comments: [{ author: 'Grace Hopper', body: 'Decided: link expires after 30 minutes. Confirmed with security.' }],
      confluencePages: [{ id: '123', title: 'Password reset specification' }]
    }
  },
  {
    name: 'solid issue without linked specification',
    band: [80, 94],
    verdict: 'Ready',
    issue: {
      ...base,
      key: 'CAL-3',
      summary: 'Add password reset',
      description: strongDescription,
      links: [{ key: 'CAL-2', summary: 'Email service', status: 'Done', done: true, type: 'is blocked by', blocking: true }],
      comments: [{ author: 'Grace Hopper', body: 'Decided: link expires after 30 minutes.' }]
    }
  },
  {
    name: 'good description but no acceptance criteria',
    band: [55, 69],
    verdict: 'Caution',
    issue: {
      ...base,
      key: 'CAL-4',
      summary: 'Improve onboarding emails',
      description: strongDescription.split('Acceptance criteria:')[0] +
        ' Rollout covers new signups first, with metrics reviewed weekly by the growth team.',
      comments: [{ author: 'Sam', body: 'Agreed the first email goes out within one hour of signup.' }],
      remoteLinks: [{ title: 'Design mock', url: 'https://example.com/mock' }]
    }
  },
  {
    name: 'thin ticket with owner only',
    band: [20, 54],
    verdict: 'Not ready',
    issue: {
      ...base,
      key: 'CAL-5',
      summary: 'Fix login',
      description: 'Login is broken for some users. Please fix soon.',
      priority: null,
      dueDate: null,
      updated: '2026-11-20T09:00:00Z'
    }
  },
  {
    name: 'empty ticket',
    band: [0, 19],
    verdict: 'Not ready',
    issue: {
      ...base,
      key: 'CAL-6',
      summary: 'Idea',
      description: '',
      assignee: null,
      priority: null,
      dueDate: null,
      updated: '2026-10-01T09:00:00Z'
    }
  },
  {
    name: 'perfect ticket behind an open blocker',
    band: [0, 49],
    verdict: 'Not ready',
    issue: {
      ...base,
      key: 'CAL-7',
      summary: 'Add password reset',
      description: strongDescription,
      links: [{ key: 'CAL-8', summary: 'Vendor access', status: 'In Progress', done: false, type: 'is blocked by', blocking: true }],
      comments: [{ author: 'Grace Hopper', body: 'Decided: link expires after 30 minutes.' }],
      confluencePages: [{ id: '123', title: 'Password reset specification' }]
    }
  }
];
