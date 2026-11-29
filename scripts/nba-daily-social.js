/* Post the daily report to Threads and Instagram via Meta official APIs.
 * Never prints access tokens. Skips cleanly when secrets are absent.
 * Does not write repo secrets. Posts at most once per platform per league day.
 */
'use strict';
const { parseArgs } = require('node:util');

const THREADS_BASE = 'https://graph.threads.net/v1.0';
const IG_BASE = 'https://graph.instagram.com/v27.0';
const MARKER_RE = /MOSPORT daily report · (\d{4}-\d{2}-\d{2})/;
const THREADS_QUOTA = 250;
const IG_QUOTA = 50;

function redact(s) {
  return String(s).replace(/access_token=[^&"'\s]+/gi, 'access_token=REDACTED')
    .replace(/("access_token"\s*:\s*")[^"]+"/gi, '$1REDACTED"');
}

function secretsFrom(env = process.env) {
  const threads = { userId: env.THREADS_USER_ID || '', token: env.THREADS_ACCESS_TOKEN || '' };
  const ig = { userId: env.IG_USER_ID || '', token: env.IG_ACCESS_TOKEN || '' };
  return {
    threads,
    ig,
    threadsReady: !!(threads.userId && threads.token),
    igReady: !!(ig.userId && ig.token)
  };
}

async function api(fetchImpl, method, url, token, body) {
  const u = new URL(url);
  const opts = { method, headers: { accept: 'application/json' }, redirect: 'manual' };
  if (method === 'GET') {
    u.searchParams.set('access_token', token);
  } else {
    const form = new URLSearchParams({ access_token: token, ...(body || {}) });
    opts.headers['content-type'] = 'application/x-www-form-urlencoded';
    opts.body = form.toString();
  }
  const res = await fetchImpl(u.toString(), opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  if (res.status < 200 || res.status >= 300) {
    const err = new Error('META_HTTP_' + res.status + ': ' + redact(text).slice(0, 300));
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

function markerDay(text) {
  const m = MARKER_RE.exec(text || '');
  return m ? m[1] : null;
}

async function alreadyPosted(fetchImpl, platform, creds, leagueDay) {
  if (platform === 'threads') {
    const data = await api(fetchImpl, 'GET',
      THREADS_BASE + '/' + creds.userId + '/threads?fields=id,text,timestamp,permalink&limit=20',
      creds.token);
    const hit = (data.data || []).find(p => markerDay(p.text) === leagueDay);
    return hit ? { id: hit.id, permalink: hit.permalink || null } : null;
  }
  const data = await api(fetchImpl, 'GET',
    IG_BASE + '/' + creds.userId + '/media?fields=id,caption,timestamp,permalink&limit=20',
    creds.token);
  const hit = (data.data || []).find(p => markerDay(p.caption) === leagueDay);
  return hit ? { id: hit.id, permalink: hit.permalink || null } : null;
}

async function checkThreadsQuota(fetchImpl, creds) {
  const data = await api(fetchImpl, 'GET',
    THREADS_BASE + '/' + creds.userId + '/threads_publishing_limit?fields=quota_usage,config',
    creds.token);
  const row = Array.isArray(data.data) ? data.data[0] : data;
  const used = Number(row && row.quota_usage);
  const total = Number(row && row.config && row.config.quota_total) || THREADS_QUOTA;
  if (!Number.isFinite(used) || used >= total) throw new Error('THREADS_RATE_LIMIT:' + used + '/' + total);
}

async function checkIgQuota(fetchImpl, creds) {
  const data = await api(fetchImpl, 'GET',
    IG_BASE + '/' + creds.userId + '/content_publishing_limit?fields=quota_usage,config',
    creds.token);
  const row = Array.isArray(data.data) ? data.data[0] : data;
  const used = Number(row && (row.quota_usage ?? (row.config && row.config.quota_usage)));
  const total = Number(row && row.config && (row.config.quota_total || row.config.quota_duration && IG_QUOTA)) || IG_QUOTA;
  if (!Number.isFinite(used) || used >= total) throw new Error('IG_RATE_LIMIT:' + used + '/' + total);
}

async function waitContainer(fetchImpl, base, id, token, field) {
  for (let i = 0; i < 8; i++) {
    const st = await api(fetchImpl, 'GET', base + '/' + id + '?fields=' + field, token);
    const v = st[field] || st.status;
    if (v === 'FINISHED' || v === 'PUBLISHED') return st;
    if (v === 'ERROR' || v === 'EXPIRED') throw new Error('CONTAINER_' + v);
    await new Promise(r => setTimeout(r, 4000));
  }
  // Text / image containers are often immediately publishable.
  return { status: 'UNKNOWN' };
}

async function publishThreads(fetchImpl, creds, text) {
  await checkThreadsQuota(fetchImpl, creds);
  const container = await api(fetchImpl, 'POST', THREADS_BASE + '/' + creds.userId + '/threads', creds.token, {
    media_type: 'TEXT', text
  });
  if (!container || !container.id) throw new Error('THREADS_CONTAINER_MISSING');
  await waitContainer(fetchImpl, THREADS_BASE, container.id, creds.token, 'status');
  const pub = await api(fetchImpl, 'POST', THREADS_BASE + '/' + creds.userId + '/threads_publish', creds.token, {
    creation_id: container.id
  });
  if (!pub || !pub.id) throw new Error('THREADS_PUBLISH_MISSING');
  return { id: pub.id, permalink: 'https://www.threads.net/@mosp_ort/post/' + pub.id };
}

async function publishInstagram(fetchImpl, creds, caption, imageUrl) {
  await checkIgQuota(fetchImpl, creds);
  const container = await api(fetchImpl, 'POST', IG_BASE + '/' + creds.userId + '/media', creds.token, {
    image_url: imageUrl, caption
  });
  if (!container || !container.id) throw new Error('IG_CONTAINER_MISSING');
  await waitContainer(fetchImpl, IG_BASE, container.id, creds.token, 'status_code');
  const pub = await api(fetchImpl, 'POST', IG_BASE + '/' + creds.userId + '/media_publish', creds.token, {
    creation_id: container.id
  });
  if (!pub || !pub.id) throw new Error('IG_PUBLISH_MISSING');
  return { id: pub.id, permalink: null };
}

async function productionLive(fetchImpl, leagueDay, expectedSha) {
  const jsonUrl = 'https://www.mosport.app/data/daily/' + leagueDay + '.json';
  const imgUrl = 'https://www.mosport.app/data/daily/' + leagueDay + '-ig.jpg';
  const res = await fetchImpl(jsonUrl, { redirect: 'manual' });
  if (res.status !== 200) return { live: false, reason: 'PAGE_HTTP_' + res.status, jsonUrl, imgUrl };
  const buf = Buffer.from(await res.arrayBuffer());
  const crypto = require('node:crypto');
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (expectedSha && sha !== expectedSha) return { live: false, reason: 'PAGE_SHA_MISMATCH', jsonUrl, imgUrl };
  const report = JSON.parse(buf.toString('utf8'));
  if (report.schema !== 'mosport-media/daily-report@1' || report.leagueDay !== leagueDay || report.skip)
    return { live: false, reason: 'PAGE_SCHEMA', jsonUrl, imgUrl };
  const img = await fetchImpl(imgUrl, { redirect: 'manual' });
  if (img.status !== 200) return { live: false, reason: 'IMAGE_HTTP_' + img.status, jsonUrl, imgUrl, report };
  const imgBuf = Buffer.from(await img.arrayBuffer());
  if (imgBuf[0] !== 0xFF || imgBuf[1] !== 0xD8)
    return { live: false, reason: 'IMAGE_NOT_JPEG', jsonUrl, imgUrl, report };
  if (report.card && report.card.sha256) {
    const imgSha = crypto.createHash('sha256').update(imgBuf).digest('hex');
    if (imgSha !== report.card.sha256)
      return { live: false, reason: 'IMAGE_SHA_MISMATCH', jsonUrl, imgUrl, report };
  }
  return { live: true, report, jsonUrl, imgUrl, sha };
}

async function run(opts) {
  const fetchImpl = opts.fetch || globalThis.fetch;
  const sec = secretsFrom(opts.env || process.env);
  const out = { schema: 'mosport-media/daily-social-run@1', skipped: false, threads: null, instagram: null, errors: [] };
  if (!sec.threadsReady && !sec.igReady) {
    out.skipped = true;
    out.reason = 'SECRETS_MISSING';
    return out;
  }
  const live = await productionLive(fetchImpl, opts.leagueDay, opts.expectedSha);
  if (!live.live) {
    out.reason = live.reason;
    throw Object.assign(new Error(live.reason), { result: out });
  }
  out.imageUrl = live.imgUrl;
  const report = live.report;
  if (opts.dryRun) {
    out.dryRun = true;
    out.reason = 'DRY_RUN';
    out.wouldPost = {
      threads: sec.threadsReady, instagram: sec.igReady,
      threadsChars: report.copy.threads.length, instagramChars: report.copy.instagram.length
    };
    return out;
  }
  if (sec.threadsReady) {
    try {
      const existing = await alreadyPosted(fetchImpl, 'threads', sec.threads, report.leagueDay);
      if (existing) out.threads = { state: 'ALREADY_POSTED', ...existing };
      else out.threads = { state: 'PUBLISHED', ...(await publishThreads(fetchImpl, sec.threads, report.copy.threads)) };
    } catch (err) {
      out.errors.push('threads:' + redact(err.message));
      out.threads = { state: 'FAILED', error: redact(err.message) };
    }
  } else {
    out.threads = { state: 'SKIPPED_NO_SECRETS' };
  }
  if (sec.igReady) {
    try {
      const existing = await alreadyPosted(fetchImpl, 'instagram', sec.ig, report.leagueDay);
      if (existing) out.instagram = { state: 'ALREADY_POSTED', ...existing };
      else out.instagram = { state: 'PUBLISHED', ...(await publishInstagram(fetchImpl, sec.ig, report.copy.instagram, live.imgUrl)) };
    } catch (err) {
      out.errors.push('instagram:' + redact(err.message));
      out.instagram = { state: 'FAILED', error: redact(err.message) };
    }
  } else {
    out.instagram = { state: 'SKIPPED_NO_SECRETS' };
  }
  if (out.errors.length) {
    const err = new Error('SOCIAL_PARTIAL_OR_FAILED');
    err.result = out;
    throw err;
  }
  out.reason = 'OK';
  return out;
}

async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      date: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      sha: { type: 'string' }
    }
  });
  if (!values.date) throw new Error('DATE_REQUIRED');
  const result = await run({ leagueDay: values.date, dryRun: values['dry-run'], expectedSha: values.sha });
  console.log(JSON.stringify(result, null, 2));
  return result;
}

module.exports = {
  secretsFrom, redact, alreadyPosted, publishThreads, publishInstagram,
  productionLive, run, main, markerDay, MARKER_RE, THREADS_BASE, IG_BASE
};

if (require.main === module) {
  main().catch(err => {
    if (err.result) console.log(JSON.stringify(err.result, null, 2));
    console.error(redact(err.message || String(err)));
    process.exitCode = err.result && err.result.reason && String(err.result.reason).startsWith('PAGE_') ? 3 : 2;
  });
}
