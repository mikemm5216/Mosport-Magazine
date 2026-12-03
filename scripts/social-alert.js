#!/usr/bin/env node
/* Open or update the daily alert issue for a social task, once per alert key.
 *
 * Exit status says whether the ALERT was recorded, not whether the social job succeeded:
 *   0  a new issue was created, or the key is already on the open issue, or a comment was added
 *   1  the GitHub API call failed or was refused (no permission): the alert is NOT recorded
 * The social job's own failure is already visible on that job; this job turning red as well made a
 * correctly recorded alert look like a second failure (2026-12-03, issue #124).
 *
 * One entry per key (target Taipei date + column): a retry or a rerun of the same task adds nothing.
 * Reading the issue and then commenting is not atomic. Callers must be serialised: the workflow runs this
 * job in the concurrency group `mosport-nba-daily-social-alert`, so a posting run and the monitor run that carry
 * the same key never execute it at the same time.
 * Uses the `gh` CLI with GH_TOKEN; prints no token. `gh` is injectable for tests.
 */
'use strict';

const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');

const KEY_RE = /^mosport-daily-social-failure:(\d{4}-\d{2}-\d{2}:(all|results|schedule|unknown)|target-unknown:(all|results|schedule|unknown):run-\d+)$/;

function realGh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * Returns { outcome: 'CREATED' | 'EXISTS' | 'COMMENTED', issue }. Throws ALERT_API_FAILED (with the step that
 * failed) when any GitHub call fails; nothing is swallowed, so the caller exits non-zero.
 */
function upsertAlert({ title, key, body, gh = realGh, bodyFile }) {
  if (!title) throw new Error('ALERT_TITLE_MISSING');
  if (!KEY_RE.test(key || '')) throw new Error('ALERT_KEY_INVALID');
  const marker = '<!-- ' + key + ' -->';
  if (!String(body || '').includes(marker)) throw new Error('ALERT_BODY_WITHOUT_KEY');
  const call = (step, args) => {
    try {
      return gh(args);
    } catch (err) {
      const e = new Error('ALERT_API_FAILED: ' + step);
      e.step = step;
      e.cause = err;
      throw e;
    }
  };
  const file = bodyFile || null;
  const bodyArgs = file ? ['--body-file', file] : ['--body', body];
  const listed = call('list', ['issue', 'list', '--state', 'open', '--search', '"' + title + '" in:title', '--json', 'number,title']);
  let issues;
  try { issues = JSON.parse(listed); } catch { const e = new Error('ALERT_API_FAILED: list'); e.step = 'list'; throw e; }
  if (!Array.isArray(issues)) { const e = new Error('ALERT_API_FAILED: list'); e.step = 'list'; throw e; }
  const issue = issues.find(i => i.title === title);
  if (!issue) {
    const created = call('create', ['issue', 'create', '--title', title, ...bodyArgs]);
    return { outcome: 'CREATED', issue: String(created).trim() || null };
  }
  const viewed = call('view', ['issue', 'view', String(issue.number), '--json', 'body,comments']);
  let seen;
  try {
    const v = JSON.parse(viewed);
    seen = [v.body || '', ...(v.comments || []).map(c => c.body || '')].join('\n');
  } catch { const e = new Error('ALERT_API_FAILED: view'); e.step = 'view'; throw e; }
  if (seen.includes(marker)) return { outcome: 'EXISTS', issue: issue.number };
  call('comment', ['issue', 'comment', String(issue.number), ...bodyArgs]);
  return { outcome: 'COMMENTED', issue: issue.number };
}

function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: {
    title: { type: 'string' }, key: { type: 'string' }, 'body-file': { type: 'string' }
  } });
  const body = fs.readFileSync(values['body-file'], 'utf8');
  const result = upsertAlert({ title: values.title, key: values.key, body, bodyFile: values['body-file'] });
  console.log(JSON.stringify(result));
  return result;
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    // Never print the underlying command output: it is not needed and must not carry credentials.
    console.error(String(err.message || err));
    process.exit(1);
  }
}

module.exports = { upsertAlert, KEY_RE, main };
