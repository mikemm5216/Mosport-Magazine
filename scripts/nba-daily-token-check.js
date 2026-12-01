/* Check Meta long-lived token expiry. Never prints tokens. Never writes secrets.
 * If a token is missing, exits 0 (social is skipped elsewhere).
 * If expiry is within 7 days, or a token is invalid, exits 2 so the workflow can open an alert issue.
 */
'use strict';
const { parseArgs } = require('node:util');
const { secretsFrom, redact, THREADS_BASE, IG_BASE, expiryOf, WARN_MS } = require('./nba-daily-social.js');

async function ping(fetchImpl, url, token) {
  const u = new URL(url);
  u.searchParams.set('access_token', token);
  const res = await fetchImpl(u.toString(), { redirect: 'manual' });
  const text = await res.text();
  if (res.status !== 200) throw new Error('TOKEN_PING_' + res.status + ':' + redact(text).slice(0, 200));
  return JSON.parse(text);
}

async function run(opts = {}) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetch || globalThis.fetch;
  const now = opts.now ? Date.parse(opts.now) : Date.now();
  const sec = secretsFrom(env);
  const out = { schema: 'mosport-media/token-check@1', skipped: false, warnings: [], failures: [] };
  if (!sec.threadsReady && !sec.igReady) {
    out.skipped = true;
    out.reason = 'SECRETS_MISSING';
    return out;
  }
  async function one(name, ready, token, meUrl, expiresName) {
    if (!ready) {
      out[name] = { state: 'SKIPPED_NO_SECRETS', expiresAt: null };
      return;
    }
    const exp = expiryOf(expiresName, env);
    try {
      const me = await ping(fetchImpl, meUrl, token);
      const rec = {
        state: 'OK',
        id: me.id || null,
        username: me.username || null,
        expiresAt: typeof exp === 'number' ? new Date(exp).toISOString() : null,
        expiresKnown: typeof exp === 'number'
      };
      if (exp === 'NEVER') {
        rec.expiresKnown = true;
        rec.note = expiresName + ' is NEVER (non-expiring token); no expiry alert.';
      } else if (exp === 'INVALID') {
        rec.state = 'EXPIRY_SECRET_INVALID';
        out.failures.push(name + ':EXPIRY_SECRET_INVALID');
      } else if (typeof exp === 'number') {
        if (exp <= now) {
          rec.state = 'EXPIRED';
          out.failures.push(name + ':EXPIRED');
        } else if (exp - now <= WARN_MS) {
          rec.state = 'EXPIRING';
          rec.daysLeft = Math.floor((exp - now) / (24 * 60 * 60 * 1000));
          out.warnings.push(name + ':EXPIRING_IN_' + rec.daysLeft + '_DAYS');
        }
      } else {
        rec.note = 'Set ' + expiresName + ' (ISO 8601, or NEVER for a non-expiring token) so expiry can be checked.';
      }
      out[name] = rec;
    } catch (err) {
      out[name] = {
        state: 'INVALID',
        error: redact(err.message),
        expiresAt: typeof exp === 'number' ? new Date(exp).toISOString() : null
      };
      out.failures.push(name + ':INVALID');
    }
  }
  await one('threads', sec.threadsReady, sec.threads.token,
    THREADS_BASE + '/me?fields=id,username', 'THREADS_TOKEN_EXPIRES_AT');
  await one('instagram', sec.igReady, sec.ig.token,
    IG_BASE + '/' + encodeURIComponent(sec.ig.userId) + '?fields=id,username', 'IG_TOKEN_EXPIRES_AT');
  out.reason = out.failures.length ? 'FAIL' : (out.warnings.length ? 'WARN' : 'OK');
  return out;
}

async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: { now: { type: 'string' } } });
  const result = await run({ now: values.now });
  console.log(JSON.stringify(result, null, 2));
  if (result.failures.length) process.exitCode = 2;
  return result;
}

module.exports = { run, main, WARN_MS };

if (require.main === module) {
  main().catch(err => {
    console.error(redact(err.message || String(err)));
    process.exitCode = 2;
  });
}
