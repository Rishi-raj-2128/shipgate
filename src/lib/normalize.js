// Convert Jira REST payloads (including Atlassian Document Format) into the
// plain shape the scoring engine consumes. Pure functions, unit tested.

export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).filter(Boolean).join('\n');
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return node.attrs?.text || '';
  if (node.type === 'emoji') return node.attrs?.shortName || '';
  if (node.type === 'date') {
    if (!node.attrs?.timestamp) return '';
    const when = new Date(Number(node.attrs.timestamp));
    return Number.isNaN(when.getTime()) ? '' : when.toISOString().slice(0, 10);
  }
  if (node.type === 'status') return node.attrs?.text || '';
  if (node.type === 'inlineCard' || node.type === 'blockCard') return node.attrs?.url || '';
  if (node.type === 'media') return node.attrs?.alt || '';

  const children = Array.isArray(node.content) ? node.content : [];
  const joined = children.map(adfToText).join(
    node.type === 'listItem' || node.type === 'paragraph' || node.type === 'heading' ? '' : ''
  );
  const blockTypes = new Set([
    'paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'rule', 'tableRow', 'taskItem', 'decisionItem'
  ]);
  if (node.type === 'listItem') return `- ${joined.trim()}`;
  if (blockTypes.has(node.type)) return `${joined.trim()}\n`;
  return joined;
}

export function stripHtml(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (entity, code) => {
      const point = Number(code);
      return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isDone(fields) {
  const category = fields?.status?.statusCategory?.key;
  if (category) return category === 'done';
  return /done|closed|resolved/i.test(fields?.status?.name || '');
}

export function normalizeLinks(issueLinks = []) {
  const seen = new Set();
  const links = Array.isArray(issueLinks) ? issueLinks : [];
  return links.filter((link) => link && typeof link === 'object').map((link) => {
    const inward = link.inwardIssue;
    const outward = link.outwardIssue;
    const other = inward || outward || {};
    const typeName = link.type?.name || 'relates to';
    // "Blocks" link: inwardIssue blocks this issue when the inward label is
    // "is blocked by" from this issue's perspective in Jira's payload, where
    // inwardIssue is the blocker. Treat inward Blocks links as blocking.
    const blocking = Boolean(inward) && /block/i.test(typeName);
    return {
      key: other.key || 'unknown',
      summary: other.fields?.summary || '',
      status: other.fields?.status?.name || '',
      done: isDone(other.fields),
      type: inward ? link.type?.inward || typeName : link.type?.outward || typeName,
      blocking
    };
  }).filter((link) => {
    const signature = `${link.key}|${link.type}|${link.blocking}`;
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  }).slice(0, 50);
}

export function normalizeIssue(raw, extras = {}) {
  const fields = raw?.fields || {};
  return {
    key: raw?.key || extras.key || 'unknown',
    summary: fields.summary || '',
    description: adfToText(fields.description).trim().slice(0, 20000),
    status: fields.status?.name || '',
    done: isDone(fields),
    assignee: fields.assignee?.displayName || null,
    reporter: fields.reporter?.displayName || null,
    priority: fields.priority?.name || null,
    dueDate: fields.duedate || null,
    created: fields.created || null,
    updated: fields.updated || null,
    labels: Array.isArray(fields.labels) ? fields.labels : [],
    links: normalizeLinks(fields.issuelinks || []),
    comments: (Array.isArray(extras.comments) ? extras.comments : [])
      .filter((comment) => comment && typeof comment === 'object')
      .map((comment) => ({
        id: comment.id || null,
        author: comment.author?.displayName || 'unknown',
        created: comment.created || null,
        body: adfToText(comment.body).trim().slice(0, 5000)
      }))
      .sort((a, b) => String(a.created || '').localeCompare(String(b.created || '')))
      .slice(-200),
    remoteLinks: (Array.isArray(extras.remoteLinks) ? extras.remoteLinks : [])
      .filter((link) => link && typeof link === 'object').slice(0, 50),
    confluencePages: (Array.isArray(extras.confluencePages) ? extras.confluencePages : [])
      .filter((page) => page && typeof page === 'object')
  };
}

export function confluencePageIdFromUrl(url) {
  if (!url || typeof url !== 'string' || url.length > 2048) return null;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  // Only Atlassian Cloud hosts. A page id lifted from any other
  // host would be fetched from the installed Confluence site,
  // silently reading an unrelated page as evidence.
  if (!parsed.hostname.endsWith('.atlassian.net')) return null;
  const pathMatch = parsed.pathname.match(/\/pages\/(\d+)(?:\/|$)/);
  if (pathMatch) return pathMatch[1];
  const pageId = parsed.searchParams.get('pageId');
  return pageId && /^\d+$/.test(pageId) ? pageId : null;
}
export function textToAdf(text) {
  const paragraphs = String(text).split(/\n{2,}/).filter(Boolean);
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((paragraph) => ({
      type: 'paragraph',
      content: paragraph.split('\n').flatMap((line, index, all) => {
        const nodes = [{ type: 'text', text: line }];
        if (index < all.length - 1) nodes.push({ type: 'hardBreak' });
        return nodes;
      })
    }))
  };
}
