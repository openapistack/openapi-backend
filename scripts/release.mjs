#!/usr/bin/env node
// Release notes and CHANGELOG tooling for .github/workflows/release.yml. No dependencies, first-party only.
//
//   node scripts/release.mjs context <tag> <out-dir>
//     Collects the commits and pull requests since the previous release into <out-dir>/context.json.
//   node scripts/release.mjs finalize <context-dir> <ai-notes-file> <out-dir>
//     Validates the AI-drafted notes (falls back to a plain commit list), writes <out-dir>/release-notes.md
//     and inserts the entry into ./CHANGELOG.md. Refuses a context.json that fails validateContext().
//
// Everything in context.json except the git metadata comes from pull request authors and is untrusted.
// The git metadata is published as is, so finalize checks that it has the form context writes for $TAG.
// The AI draft is treated the same way: it must pass validateNotes() before it is published.

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const PACKAGE = 'openapi-backend';
const CHANGELOG = 'CHANGELOG.md';
const CHANGELOG_HEADER = `# Changelog

All notable changes to openapi-backend. This project follows [Semantic Versioning](https://semver.org).
`;
const SECTIONS = ['Breaking changes', 'Security', 'Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Dependencies'];
const MAX_NOTES_LENGTH = 15000;

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();

const parseVersion = (tag) => {
  const m = SEMVER.exec(tag);
  return m && { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] };
};

export const compareVersions = (a, b) => {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  for (const k of ['major', 'minor', 'patch']) {
    if (va[k] !== vb[k]) return va[k] - vb[k];
  }
  if (va.pre === vb.pre) return 0;
  if (!va.pre) return 1;
  if (!vb.pre) return -1;
  return va.pre.localeCompare(vb.pre, 'en', { numeric: true });
};

const compareUrl = (repository, previousTag, tag) =>
  previousTag
    ? `https://github.com/${repository}/compare/${previousTag}...${tag}`
    : `https://github.com/${repository}/commits/${tag}`;

const truncate = (text, max) => (text.length > max ? `${text.slice(0, max)}\n[truncated]` : text);

// Drops HTML comments (PR template boilerplate). Repeats until stable, so `<!<!-- -->--` can't leave one behind.
const stripComments = (text) => {
  let previous;
  do {
    previous = text;
    text = text.replace(/<!--[\s\S]*?-->/g, '');
  } while (text !== previous);
  return text;
};

const cleanBody = (text) =>
  truncate(
    stripComments(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
    2000,
  );

// Version commits from `npm version`, and the bot commits this pipeline and sbom.yml push to main.
const isNoise = (commit) =>
  /^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(commit.subject) ||
  /^chore: (update SBOM and third party notices|changelog for )/.test(commit.subject);

async function fetchPull(repository, sha) {
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  if (process.env.GH_TOKEN) headers.authorization = `Bearer ${process.env.GH_TOKEN}`;
  const res = await fetch(`https://api.github.com/repos/${repository}/commits/${sha}/pulls`, { headers });
  if (!res.ok) {
    console.warn(`::warning::Could not look up the pull request for ${sha}: HTTP ${res.status}`);
    return null;
  }
  const pull = (await res.json()).find((p) => p.merged_at && p.base?.repo?.full_name === repository);
  if (!pull) return null;
  const bot = pull.user?.type === 'Bot';
  return {
    number: pull.number,
    title: pull.title,
    author: pull.user?.login,
    bot,
    labels: (pull.labels || []).map((l) => l.name),
    // Bot bodies (Dependabot) are pages of upstream release notes. The title says enough.
    body: bot ? '' : cleanBody(pull.body),
  };
}

// Runtime-relevant package.json fields that changed between two tags, as { field: { from, to } }.
function packageJsonChanges(from, to) {
  const read = (ref) => JSON.parse(git('show', `${ref}:package.json`));
  const [a, b] = [read(from), read(to)];
  const changes = {};
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies', 'engines']) {
    for (const name of new Set([...Object.keys(a[field] || {}), ...Object.keys(b[field] || {})])) {
      const [before, after] = [a[field]?.[name] ?? null, b[field]?.[name] ?? null];
      if (before !== after) changes[`${field}.${name}`] = { from: before, to: after };
    }
  }
  return changes;
}

// Keeps the prompt, and what a release costs in AI credits, bounded.
const MAX_CONTEXT_LENGTH = 90000;
function shrinkToFit(ctx) {
  const steps = [
    (c) => ((c.body = truncate(c.body, 500)), c.pull && (c.pull.body = truncate(c.pull.body, 500))),
    (c) => (c.files = c.files.slice(0, 5)),
    (c) => ((c.body = ''), c.pull && (c.pull.body = '')),
  ];
  for (const step of steps) {
    if (JSON.stringify(ctx, null, 2).length <= MAX_CONTEXT_LENGTH) return;
    ctx.commits.forEach(step);
  }
  while (JSON.stringify(ctx, null, 2).length > MAX_CONTEXT_LENGTH) ctx.commits.pop();
}

async function context(tag, outDir) {
  const version = parseVersion(tag);
  if (!version) throw new Error(`Not a release tag: ${tag}`);
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) throw new Error('GITHUB_REPOSITORY is not set');
  git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`);

  const tags = git('tag', '--list')
    .split('\n')
    .filter((t) => parseVersion(t));
  // A stable release covers everything since the previous stable release, prereleases included.
  const candidates = tags.filter((t) => compareVersions(t, tag) < 0 && (version.pre || !parseVersion(t).pre));
  const previousTag = candidates.sort(compareVersions).pop() || null;
  const latest = !version.pre && tags.every((t) => parseVersion(t).pre || compareVersions(t, tag) <= 0);
  const range = previousTag ? `${previousTag}..${tag}` : tag;

  const SEP = '\x1e';
  const log = git('log', '--first-parent', `--format=%H%x1f%an%x1f%s%x1f%b${SEP}`, range);
  const commits = [];
  for (const entry of log
    .split(SEP)
    .map((e) => e.trim())
    .filter(Boolean)) {
    const [sha, authorName, subject, body] = entry.split('\x1f');
    const commit = { sha: sha.slice(0, 7), subject, authorName, body: cleanBody(body) };
    if (isNoise(commit)) continue;
    commit.files = previousTag
      ? git('diff', '--name-only', `${sha}^1`, sha).split('\n').filter(Boolean).slice(0, 40)
      : [];
    commit.pull = await fetchPull(repository, sha);
    commits.push(commit);
  }

  const ctx = {
    package: PACKAGE,
    // From package.json at both tags: maintainer-controlled, unlike everything in `commits`.
    packageJsonChanges: previousTag ? packageJsonChanges(previousTag, tag) : {},
    repository,
    tag,
    previousTag,
    date: git('for-each-ref', '--format=%(creatordate:short)', `refs/tags/${tag}`),
    prerelease: Boolean(version.pre),
    latest,
    compareUrl: compareUrl(repository, previousTag, tag),
    commits,
  };
  shrinkToFit(ctx);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'context.json'), `${JSON.stringify(ctx, null, 2)}\n`);
  const hasEntry = existsSync(CHANGELOG) && changelogEntry(readFileSync(CHANGELOG, 'utf8'), tag) !== null;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `has_entry=${hasEntry}\n`);
  console.log(`${tag}: ${commits.length} commits since ${previousTag || 'the beginning'}`);
}

// context.json reaches finalize as a workflow artifact, and its git metadata goes into CHANGELOG.md, the release body
// and the release flags unescaped. Returns the reasons it can't be what context() wrote for this release.
export function validateContext(ctx, env = process.env) {
  const version = typeof ctx?.tag === 'string' && parseVersion(ctx.tag);
  if (!version) return ['tag is not a release tag'];
  const problems = [];
  const check = (ok, problem) => ok || problems.push(problem);
  const { repository, previousTag } = ctx;
  check(!env.TAG || ctx.tag === env.TAG, `tag is not ${env.TAG}`);
  check(ctx.package === PACKAGE, `package is not ${PACKAGE}`);
  check(typeof repository === 'string' && /^[\w.-]+\/[\w.-]+$/.test(repository), 'repository is not owner/name');
  check(!env.GITHUB_REPOSITORY || repository === env.GITHUB_REPOSITORY, `repository is not ${env.GITHUB_REPOSITORY}`);
  check(
    previousTag === null ||
      (typeof previousTag === 'string' && parseVersion(previousTag) && compareVersions(previousTag, ctx.tag) < 0),
    'previousTag is not an earlier release tag',
  );
  check(ctx.compareUrl === compareUrl(repository, previousTag, ctx.tag), 'compareUrl does not match the tags');
  check(typeof ctx.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ctx.date), 'date is not YYYY-MM-DD');
  check(ctx.prerelease === Boolean(version.pre), 'prerelease does not match the tag');
  check(ctx.latest === false || (ctx.latest === true && !version.pre), 'latest is not a boolean the tag allows');
  check(
    Array.isArray(ctx.commits) &&
      ctx.commits.every((c) => /^[0-9a-f]{7}$/.test(c?.sha) && (!c.pull || Number.isInteger(c.pull.number))),
    'commits are not a list of short SHAs with numbered pull requests',
  );
  return problems;
}

// Every reference the notes may contain must already appear in the context.
export function allowedRefs(ctx) {
  const numbers = new Set();
  const authors = new Set();
  const shas = new Set();
  for (const c of ctx.commits) {
    shas.add(c.sha);
    for (const text of [c.subject, c.body, c.pull?.title, c.pull?.body]) {
      for (const [, n] of (text || '').matchAll(/#(\d+)\b/g)) numbers.add(n);
    }
    if (c.pull) {
      numbers.add(String(c.pull.number));
      if (!c.pull.bot && c.pull.author) authors.add(c.pull.author.toLowerCase());
    }
  }
  return {
    numbers,
    authors,
    shas,
    pulls: new Set(ctx.commits.filter((c) => c.pull).map((c) => String(c.pull.number))),
  };
}

// Strips single-line, single-backtick inline code spans (such as `Promise<void>`) in a way that stays aligned with
// CommonMark parsing. Rejects multi-backtick runs, backslash-escaped backticks outside code spans, and unmatched
// backticks so a draft cannot desync the prose checks from the Markdown renderer.
function stripInlineCode(text) {
  const problems = [];
  if (/`{2,}/.test(text)) problems.push('contains multi-backtick code syntax');
  const outLines = [];
  for (const line of text.split('\n')) {
    let out = '';
    let i = 0;
    let inCode = false;
    while (i < line.length) {
      const ch = line[i];
      if (!inCode && ch === '\\' && i + 1 < line.length) {
        if (line[i + 1] === '`') problems.push('contains an escaped backtick');
        out += ch + line[i + 1];
        i += 2;
        continue;
      }
      if (ch === '`') {
        inCode = !inCode;
        if (!inCode) out += '``';
        i += 1;
        continue;
      }
      if (!inCode) out += ch;
      i += 1;
    }
    if (inCode) {
      problems.push('contains an unmatched backtick');
      outLines.push(line);
    } else {
      outLines.push(out);
    }
  }
  return { prose: outLines.join('\n'), problems };
}

// Expands tabs to 4-column stops per CommonMark block-structure rules.
function expandTabs(line) {
  let out = '';
  for (const ch of line) {
    if (ch === '\t') out += ' '.repeat(4 - (out.length % 4));
    else out += ch;
  }
  return out;
}

// Walks each line of prose (with single-backtick inline code already stripped) through arbitrary nested CommonMark
// block containers (blockquotes `>` and bullet/ordered list markers) to detect fenced/indented code blocks, headings,
// setext underlines, thematic breaks, GFM table delimiter rows, and link reference definitions at every nesting depth.
function checkBlocks(prose, problems) {
  let inParagraph = false;
  for (const rawLine of prose.split('\n')) {
    const expanded = expandTabs(rawLine);
    if (!expanded.trim()) {
      inParagraph = false;
      continue;
    }

    // Top-level indented code block (cannot interrupt an open paragraph in CommonMark).
    if (!inParagraph && /^ {4}/.test(expanded)) {
      problems.push('contains a code block');
      continue;
    }

    let rest = expanded;
    let rawRest = rawLine;
    let inContainer = false;
    const hasLeadingIndent = /^ +/.test(expanded);
    inParagraph = false;

    for (let trimmed = rest.replace(/^ +/, ''); trimmed; trimmed = rest.replace(/^ +/, '')) {
      // Thematic break or setext heading underline at this nesting depth (checked before list-marker peeling
      // so `* * *`, `- - -`, `---`, `___`, `===` inside containers are caught before `-` or `*` is peeled).
      if (/^(?:=+|-+|(?:\* *){3,}|(?:- *){3,}|(?:_ *){3,}) *$/.test(trimmed)) {
        problems.push('contains a setext heading or horizontal rule');
        break;
      }

      // GFM table delimiter row (e.g. `| - | - |`, `- | -`, `:---:`) at this nesting depth. Tables are not
      // used in release notes, and in GFM a table terminates a paragraph so a following 4-space indented line
      // starts an indented code block.
      if (/^(?:[|] *)?:?-+:?(?: *[|] *:?-+:?)*(?: *[|])? *$/.test(trimmed)) {
        problems.push('contains a markdown table');
        break;
      }

      // Fenced code block (`~~~` or multi-backtick fence) at this nesting depth.
      if (/^(?:`{3,}|~{3,})/.test(trimmed)) {
        problems.push('contains a code block');
        break;
      }

      // ATX heading at this nesting depth: only unindented top-level `### <AllowedSection>` is permitted.
      const heading = /^(#{1,6})(?: +(.*)| *)$/.exec(trimmed);
      if (heading) {
        const [, level, title = ''] = heading;
        if (inContainer || hasLeadingIndent || level !== '###' || !SECTIONS.includes(title.trim())) {
          problems.push(`unexpected heading "${level}${title ? ` ${title}` : ''}"`);
        }
        break;
      }

      // Reference-style link definition at this nesting depth.
      if (/^\[(?:[^[\]\\]|\\[\s\S])*\]:/.test(trimmed)) {
        problems.push('contains a markdown link or image');
        break;
      }

      // Peel one CommonMark container marker (blockquote `>` or bullet/ordered list marker).
      const rawTrimmed = rawRest.replace(/^[ \t]+/, '');
      const container = /^(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))/.exec(rawTrimmed);
      if (!container) {
        inParagraph = true;
        break;
      }

      inContainer = true;
      const markerLen = container[0].length;
      // After a blockquote marker (optional single space) or list marker (single separator space),
      // 4+ expanded spaces or a literal tab before content starts an indented code block.
      const afterExp = trimmed.slice(markerLen);
      const afterRaw = rawTrimmed.slice(markerLen);
      const postMarkerExp = afterExp.startsWith(' ') ? afterExp.slice(1) : afterExp;
      const postMarkerRaw = afterRaw.startsWith(' ') ? afterRaw.slice(1) : afterRaw;

      if (postMarkerExp.trim() && (/^ {4}/.test(postMarkerExp) || /^\t/.test(postMarkerRaw))) {
        problems.push('contains a code block');
        break;
      }

      rest = postMarkerExp;
      rawRest = postMarkerRaw;
    }
  }
}

// A GFM bare email autolink. Checked against prose only: cmark-gfm's autolink extension postprocesses text nodes, so
// an address inside an inline code span is never linked, while `pkg@semver` notation outside one stays rejected.
const EMAIL = /[\w.!#$%&'*+/=?^`{|}~-]@[a-z0-9_-]+(?:\.[a-z0-9_-]+)+/i;

// Returns the list of problems with an AI draft. An empty list means it can be published as is.
export function validateNotes(notes, ctx) {
  const normalized = notes.replace(/\r\n?/g, '\n');
  const problems = [];
  if (!normalized.trim()) problems.push('empty');
  if (normalized.length > MAX_NOTES_LENGTH) {
    problems.push(`longer than ${MAX_NOTES_LENGTH} characters`);
    return problems;
  }
  const refs = allowedRefs(ctx);
  // Inline code renders as text, so `Promise<void>` is fine. URLs are rejected inside it too, but GFM autolinks
  // text nodes only, so an address in a code span is inert and `qs@6.15.3` can be named as is.
  const { prose, problems: codeProblems } = stripInlineCode(normalized);
  problems.push(...codeProblems);
  if (/<[a-z!/?]/i.test(prose) || /<[^\s<>]+@[^\s<>]+>/.test(normalized)) {
    problems.push('contains HTML or an autolink');
  }
  if (/\]\s*[([]|^[ \t]*(?:(?:>|[-*+]|\d+[.)])[ \t]*)*\[(?:[^[\]\\]|\\[\s\S])*\]:/m.test(prose)) {
    problems.push('contains a markdown link or image');
  }
  if (
    /:\/\/|www\.|(?:javascript|data|vbscript|file|mailto):|\/\/[a-z0-9_-]+(?:\.[a-z0-9_-]+)+/i.test(normalized) ||
    EMAIL.test(prose)
  ) {
    problems.push('contains a URL');
  }
  // Escapes and entities are decoded by the renderer, after the checks here: a&#64;evil.example becomes an email link.
  if (/\\|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);/i.test(prose)) problems.push('contains an escape or an HTML entity');
  // GitHub links owner/repo#123 and owner/repo@sha to other repositories, whatever the number or SHA is here.
  if (/[\w.-]#\d|[\w.-]@[\da-f]{7,40}\b/i.test(prose)) problems.push('references another repository');
  checkBlocks(prose, problems);
  for (const [, n] of normalized.matchAll(/#(\d+)\b/g)) {
    if (!refs.numbers.has(n)) problems.push(`references #${n}, which is not in the release`);
  }
  return [...new Set(problems)];
}

// A GitHub mention: `@` and a login, not glued to a word, a path or a link target. The boundary is a lookbehind so
// text right after an inline code span is still scanned, and the replacement never re-emits a consumed character.
const MENTION = /(?<![\w[/])@([a-z\d](?:[a-z\d-]*[a-z\d])?)(?![\w/-])/gi;
const CODE_SPAN = /`[^`\n]*`/;
// Code spans come first, so mentions inside one are left alone.
const MENTION_OR_CODE_SPAN = new RegExp(`${CODE_SPAN.source}|${MENTION.source}`, 'gi');

// Wraps @mentions of anyone who didn't author a pull request in this release in backticks, so nobody gets pinged.
// A mention that touches an inline code span gets a space, so the backticks wrapped around it can never meet the
// backticks of the span: `code`@someone becomes `code` `@someone`, never `code``@someone`.
export const neutralizeMentions = (text, refs) =>
  text.replace(MENTION_OR_CODE_SPAN, (match, login, offset, whole) => {
    if (!login || refs.authors.has(login.toLowerCase())) return match;
    const space = (i) => (whole[i] === '`' ? ' ' : '');
    return `${space(offset - 1)}\`@${login}\`${space(offset + match.length)}`;
  });

const escapeMarkdown = (text) => text.replace(/[<>[\]\\`*_|]/g, (c) => `\\${c}`);

// Deterministic fallback: one line per commit, nothing interpreted.
export function fallbackNotes(ctx) {
  const refs = allowedRefs(ctx);
  const line = (c) => {
    const pr = c.pull ? ` (#${c.pull.number})` : ` (${c.sha})`;
    return `- ${neutralizeMentions(escapeMarkdown(c.pull?.title || c.subject), refs)}${pr}`;
  };
  const isDep = (c) => c.pull?.bot || /^(chore|build)\(deps(-dev)?\)|^bump /i.test(c.subject);
  const changes = ctx.commits.filter((c) => !isDep(c)).map(line);
  const deps = ctx.commits.filter(isDep).map(line);
  let out = '';
  if (changes.length) out += `### Changed\n\n${changes.join('\n')}\n\n`;
  if (deps.length) out += `### Dependencies\n\n${deps.join('\n')}\n\n`;
  return out.trim() || '_No changes since the previous release._';
}

// GitHub links #123, @user and short SHAs in release bodies by itself, but not in a committed markdown file.
export function linkify(notes, ctx) {
  const refs = allowedRefs(ctx);
  const base = `https://github.com/${ctx.repository}`;
  return notes
    .split(/(`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/(^|[^\w[/])#(\d+)\b/g, (m, pre, n) =>
              refs.numbers.has(n) ? `${pre}[#${n}](${base}/${refs.pulls.has(n) ? 'pull' : 'issues'}/${n})` : m,
            )
            .replace(MENTION, (m, login) =>
              refs.authors.has(login.toLowerCase()) ? `[@${login}](https://github.com/${login})` : m,
            )
            .replace(/(^|[^\w[/])([0-9a-f]{7})\b/g, (m, pre, sha) =>
              refs.shas.has(sha) ? `${pre}[${sha}](${base}/commit/${sha})` : m,
            ),
    )
    .join('');
}

const headingVersion = (line) => /^## \[([^\]]+)\]/.exec(line)?.[1];

export function changelogEntry(changelog, tag) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => headingVersion(l) === tag);
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .join('\n')
    .trim();
}

export function insertChangelogEntry(changelog, tag, entry) {
  const lines = changelog.split('\n');
  let at = lines.findIndex(
    (l) => headingVersion(l) && parseVersion(headingVersion(l)) && compareVersions(headingVersion(l), tag) < 0,
  );
  if (at === -1) at = lines.length;
  lines.splice(at, 0, ...entry.trimEnd().split('\n'), '');
  return `${lines.join('\n').trimEnd()}\n`;
}

export function finalize(contextDir, aiNotesFile, outDir) {
  const ctx = JSON.parse(readFileSync(join(contextDir, 'context.json'), 'utf8'));
  const invalid = validateContext(ctx);
  if (invalid.length) throw new Error(`Refusing ${join(contextDir, 'context.json')}: ${invalid.join('; ')}`);
  const changelog = existsSync(CHANGELOG) ? readFileSync(CHANGELOG, 'utf8') : CHANGELOG_HEADER;
  const existing = changelogEntry(changelog, ctx.tag);

  let notes;
  let source;
  if (existing) {
    // Already in CHANGELOG.md (a re-run, or an entry written by hand): publish it as is.
    notes = existing;
    source = 'changelog';
  } else {
    const raw = existsSync(aiNotesFile) ? readFileSync(aiNotesFile, 'utf8').trim() : '';
    const draft = neutralizeMentions(raw, allowedRefs(ctx));
    const problems = draft ? validateNotes(draft, ctx) : ['no draft'];
    if (problems.length) {
      console.log(`::warning::AI draft rejected (${problems.join('; ')}). Using the commit list instead.`);
      notes = fallbackNotes(ctx);
      source = 'fallback';
    } else {
      notes = draft;
      source = 'ai';
    }
    const heading = `## [${ctx.tag}](${ctx.compareUrl}) - ${ctx.date}`;
    writeFileSync(CHANGELOG, insertChangelogEntry(changelog, ctx.tag, `${heading}\n\n${linkify(notes, ctx)}\n`));
  }

  const base = `https://github.com/${ctx.repository}`;
  const footer = [
    '---',
    '',
    `**Full changelog**: ${ctx.compareUrl}`,
    `**npm**: https://www.npmjs.com/package/${ctx.package}/v/${ctx.tag}`,
    '',
    `The CycloneDX SBOMs, license listings and third-party notices for this release are attached below. ` +
      `To check that the npm package was built from this tag, see [Verifying a release](${base}/blob/main/SECURITY.md#verifying-a-release).`,
  ].join('\n');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'release-notes.md'), `${notes}\n\n${footer}\n`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `source=${source}\nlatest=${ctx.latest}\nprerelease=${ctx.prerelease}\n`);
  }
  console.log(`${ctx.tag}: notes from ${source}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'context') await context(...args);
  else if (command === 'finalize') finalize(...args);
  else {
    console.error('Usage: release.mjs context <tag> <out-dir> | finalize <context-dir> <ai-notes-file> <out-dir>');
    process.exit(1);
  }
}
