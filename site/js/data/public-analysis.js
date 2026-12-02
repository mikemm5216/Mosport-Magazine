/*
 * Public game analysis reader (mosport-b/public-analysis@1, Founder L2 2026-11-29 16:28
 * Taipei: Magazine #50 7253143563, NBA #170 7253144076). DATA writes the file, MEDIA reads it.
 *
 * validate(raw, opts) checks the envelope, then the pregame and postgame blocks
 * independently. view(raw, opts) returns the public view model with every invalid
 * block dropped as a whole (null). Nothing is filled, estimated, repaired or rounded:
 * a block either passes every check or does not reach a page.
 *
 * Older files may still carry a B research prediction (NBA #177 Season Record v1) and
 * B-derived postgame stats. validate() still checks them so a historical file stays
 * verifiable, but view() never passes them on (Founder 2026-12-01): picks and postgame
 * review numbers come only from Mosport-NBA (A).
 *
 * opts: { now?: ISO (blocks dated after it are rejected), isTeam?: code => bool }
 */
(function (root) {
  'use strict';
  var SCHEMA = 'mosport-b/public-analysis@1';
  var AUTHORITY = 'https://github.com/mikemm5216/Mosport-Magazine/issues/50#issuecomment-7253143563';
  /* The same margin the daily job keeps for a saved pregame observation. */
  var PREGAME_MARGIN_MS = 10 * 60 * 1000;
  var HOSTS = ['nba.com', 'www.nba.com', 'stats.nba.com', 'cdn.nba.com', 'espn.com', 'www.espn.com', 'site.api.espn.com'];
  var ABSTAIN = ['TIE', 'MISSING_RECORD', 'ZERO_GAMES', 'SOURCE_CONFLICT'];
  var STATS = ['rebounds', 'assists', 'steals', 'blocks', 'turnovers', 'pointsOffTurnovers', 'pointsInPaint', 'fastBreakPoints'];
  var TEAM_FACTS = ['wins', 'losses', 'conference', 'confRank', 'gamesBack', 'streak', 'lastTen', 'homeRecord', 'roadRecord', 'restDays', 'backToBack'];
  /* No probability, odds or percent chance; no adjective the numbers do not imply. */
  /* DATA's list (scripts/nba-analysis.js `forbidden`, kept identical; a unit test compares them), applied after NFKC. */
  var FORBIDDEN = /\b(?:probabilit(?:y|ies)|odds|chances?|percent(?:age)?s?|per[\s-]+cent|pct|likelihood|probable|underdogs?|projected|projections?|certainty|certain|assured|predict(?:ed|ing)\s+to\s+win|expected\s+to\s+win|crush(?:ed|es|ing)?|elite|confidence|confident|dominant|dominat(?:e|es|ed|ing)|struggl(?:e|es|ed|ing)|favou?rites?|favou?red|guaranteed?|likely|unlikely|lock of the|outclass(?:ed|es)?|overwhelm(?:ed|ing)?|bets?|betting)\b|[%‰‱]|看好|被看好|預期獲勝|有望獲勝|可能|機率|概率|勝率|賠率|勝算|百分[比之]|信心|碾壓|壓倒|掙扎|低迷|必勝|穩贏/i;

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype; }
  function exact(o, required, optional) {
    if (!isObj(o)) return false;
    var keys = Object.keys(o), allowed = required.concat(optional || []);
    return required.every(function (k) { return own(o, k); }) && keys.every(function (k) { return allowed.indexOf(k) !== -1; });
  }
  function count(n) { return Number.isSafeInteger(n) && n >= 0; }
  function clean(s) { return !FORBIDDEN.test(s) && !FORBIDDEN.test(s.normalize('NFKC')); }
  function text(s) { return typeof s === 'string' && s.trim().length > 0 && s.length <= 500 && clean(s); }
  var ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|([+-])(\d{2}):(\d{2}))$/;
  /* Calendar-valid only: Date.parse would roll 2026-09-31 over to 10-01. */
  function at(s) {
    var m = typeof s === 'string' && ISO.exec(s);
    if (!m) return NaN;
    var y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], sec = m[6] === undefined ? 0 : +m[6];
    var probe = new Date(Date.UTC(y, mo - 1, d));
    if (mo < 1 || mo > 12 || d < 1 || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d || h > 23 || mi > 59 || sec > 59) return NaN;
    if (m[7] && (+m[8] > 14 || +m[9] > 59)) return NaN;
    return Date.parse(s);
  }
  function instant(s) { return Number.isFinite(at(s)); }
  function safeUrl(s) {
    if (typeof s !== 'string' || s.length > 400 || /[\s"<>\\]/.test(s)) return false;
    var u;
    try { u = new URL(s); } catch (e) { return false; }
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    if (HOSTS.indexOf(u.hostname) !== -1) return true;
    return u.hostname === 'github.com' && /^\/mikemm5216\//.test(u.pathname);
  }
  /* Fixed source builder (controller design decision after Codex re-review 3 BLOCK 7255181136 / WORLD
     7255181764). A public source is {label, url, observedAt} where label is a fixed kind and url is BUILT
     here from the kind and the game; no URL is ever taken from an input file. The build re-emits every
     source through this builder and the page builds every href through it. Kinds are DATA's exact labels. */
  var NBA_STANDINGS_URL = 'https://stats.nba.com/stats/leaguestandingsv3?LeagueID=00&Season=2026-27&SeasonType=Regular%20Season';
  var ESPN_STANDINGS_URL = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=2027';
  /* Private Mosport-NBA records allowed as pregame evidence, by game (shown as plain text, never linked). */
  var INTERNAL_RECORDS = { '0022600274': 'https://github.com/mikemm5216/Mosport-NBA/issues/176#issuecomment-7059004271' };
  var ET_DAY = typeof Intl !== 'undefined' ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }) : null;
  function leagueDay(game) { return ET_DAY.format(new Date(game.tipoffAt)).replace(/-/g, ''); }
  var SOURCE_KINDS = {
    'NBA box score': { en: 'NBA box score', zh: 'NBA 技術統計', urls: function (g) { return ['https://www.nba.com/game/' + g.nbaGameId + '/box-score']; } },
    'NBA game page': { en: 'NBA game page', zh: 'NBA 比賽頁面', urls: function (g) { return ['https://www.nba.com/game/' + g.away.toLowerCase() + '-vs-' + g.home.toLowerCase() + '-' + g.nbaGameId]; } },
    'ESPN scoreboard': { en: 'ESPN scoreboard', zh: 'ESPN 比分', urls: function (g) { return ['https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=' + leagueDay(g) + '&limit=200']; } },
    'Official standings cross-check': { en: 'Official standings', zh: '官方戰績', urls: function () { return [NBA_STANDINGS_URL, ESPN_STANDINGS_URL]; } },
    /* Prior-game witnesses: the allowed URLs come from the build's verified records (ctx), never from the input;
       pages show them as plain text. */
    'NBA season schedule (prior game)': { en: 'NBA season schedule', zh: 'NBA 賽程', noLink: true, witness: true, urls: function (g, ctx) { return (ctx && ctx.scheduleUrls) || []; } },
    'NBA pinned prior final': { en: 'NBA final (previous game)', zh: 'NBA 終場（上一場）', noLink: true, witness: true, urls: function (g, ctx) { return (ctx && ctx.priorFinalUrls) || []; } },
    'NBA #176 INITIAL record': { en: 'NBA internal record', zh: 'NBA 內部紀錄', noLink: true, internal: true,
      urls: function (g) { return own(INTERNAL_RECORDS, g.nbaGameId) ? [INTERNAL_RECORDS[g.nbaGameId]] : []; } }
  };
  /** The builder's URL for a recorded {label, url} of this game, or null (unknown kind or a URL the builder would not produce). */
  function builtUrl(s, game, ctx) {
    if (!s || typeof s.label !== 'string' || !own(SOURCE_KINDS, s.label) || !game) return null;
    var list = SOURCE_KINDS[s.label].urls(game, ctx);
    var i = list.indexOf(s.url);
    return i === -1 ? null : list[i];
  }
  /** Display text and the href built for this game (null when the kind is never linked). */
  function sourceKind(s, game) {
    if (!s || typeof s.label !== 'string' || !own(SOURCE_KINDS, s.label)) return null;
    var k = SOURCE_KINDS[s.label];
    var href = null;
    if (game && !k.noLink) { href = builtUrl(s, game); if (!href) return null; }
    return { en: k.en, zh: k.zh, internal: !!k.internal, href: href };
  }
  /* game: the file's own envelope. Kinds whose URL depends only on the game must equal the builder's URL;
     prior-game witnesses are checked against verified records by the build. */
  function source(s, notAfter, game) {
    if (!(exact(s, ['label', 'url', 'observedAt']) && typeof s.label === 'string' && own(SOURCE_KINDS, s.label) && safeUrl(s.url) &&
      instant(s.observedAt) && at(s.observedAt) <= notAfter)) return false;
    var k = SOURCE_KINDS[s.label];
    return k.witness ? true : !!(game && builtUrl(s, game));
  }
  function sources(list, notAfter, game) {
    return Array.isArray(list) && list.length > 0 && list.length <= 12 && list.every(function (s) { return source(s, notAfter, game); });
  }
  function wl(r) { return exact(r, ['wins', 'losses']) && count(r.wins) && count(r.losses); }

  function teamFacts(f) {
    if (!exact(f, [], TEAM_FACTS)) return false;
    if (own(f, 'wins') !== own(f, 'losses')) return false;
    if (own(f, 'wins') && !(count(f.wins) && count(f.losses))) return false;
    if (own(f, 'conference') && f.conference !== 'East' && f.conference !== 'West') return false;
    if (own(f, 'confRank') && !(Number.isSafeInteger(f.confRank) && f.confRank >= 1 && f.confRank <= 15)) return false;
    if (own(f, 'gamesBack') && !(typeof f.gamesBack === 'number' && f.gamesBack >= 0 && f.gamesBack * 2 === Math.round(f.gamesBack * 2))) return false;
    if (own(f, 'streak') && !(exact(f.streak, ['type', 'count']) && (f.streak.type === 'W' || f.streak.type === 'L') &&
        Number.isSafeInteger(f.streak.count) && f.streak.count > 0)) return false;
    if (['lastTen', 'homeRecord', 'roadRecord'].some(function (k) { return own(f, k) && !wl(f[k]); })) return false;
    if (own(f, 'lastTen') && f.lastTen.wins + f.lastTen.losses > 10) return false;
    if (own(f, 'restDays') && !count(f.restDays)) return false;
    if (own(f, 'backToBack') && typeof f.backToBack !== 'boolean') return false;
    return true;
  }

  /* Value at a dotted path inside a block, own properties only. */
  function lookup(block, path) {
    if (typeof path !== 'string' || !/^(?:facts|researchPrediction|predictionCheck)(?:\.[A-Za-z0-9]+)+$/.test(path)) return undefined;
    return path.split('.').reduce(function (node, key) {
      return node != null && typeof node === 'object' && own(node, key) ? node[key] : undefined;
    }, block);
  }
  /* Every digit run in en and zh must equal one of the sentence's bound values. */
  function sentence(block, s) {
    if (!exact(s, ['id', 'en', 'zh', 'bindings']) || typeof s.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(s.id)) return false;
    if (!Array.isArray(s.bindings) || !s.bindings.length || s.bindings.length > 12) return false;
    var values = s.bindings.map(function (b) { return lookup(block, b); });
    if (!values.every(function (v) { return (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean' || text(v); })) return false;
    var bound = values.map(String);
    return [s.en, s.zh].every(function (t) {
      /* Any Unicode digit counts; a full-width or other non-ASCII digit is refused outright. */
      var runs = t.match(/\p{Nd}+/gu) || [];
      return text(t) && runs.every(function (run) { return /^[0-9]+$/.test(run) && bound.indexOf(run) !== -1; }) &&
        (t.normalize('NFKC').match(/\p{Nd}+/gu) || []).length === runs.length;
    });
  }
  function sentences(block) {
    var seen = {};
    return Array.isArray(block.sentences) && block.sentences.length <= 20 && block.sentences.every(function (s) {
      if (!sentence(block, s) || seen[s.id]) return false;
      seen[s.id] = true;
      return true;
    });
  }

  /* NBA #177 Season Record v1: compare season win ratios by integer cross-products. */
  function seasonRecordPick(away, home, raw) {
    if (!away || !home) return { pick: null, reason: 'MISSING_RECORD' };
    var aG = away.wins + away.losses, hG = home.wins + home.losses;
    if (!aG || !hG) return { pick: null, reason: 'ZERO_GAMES' };
    var delta = away.wins * hG - home.wins * aG;
    if (delta === 0) return { pick: null, reason: 'TIE' };
    return { pick: delta > 0 ? raw.away : raw.home, reason: null };
  }
  function prediction(p, raw, block, tip, notAfter) {
    if (p === null) return true;
    if (!exact(p, ['label', 'rule', 'pick', 'abstainReason', 'inputs', 'baseline', 'lockedAt', 'evidence'])) return false;
    if (!exact(p.label, ['en', 'zh']) || p.label.en !== 'Research prediction' || p.label.zh !== '研究預測') return false;
    if (p.rule !== 'season-record@1') return false;
    /* Contract addendum 2 (17:20): lockedAt <= frozenAt and evidence.observedAt <= frozenAt (frozenAt is
       already >= 10 min before tip-off). No order between lock and evidence: a live run observes its
       sources and then locks; 0274 locked and was publicly witnessed later (NBA #176). */
    var lock = at(p.lockedAt);
    if (!Number.isFinite(lock) || !(lock < tip) || lock > notAfter) return false;
    if (!source(p.evidence, notAfter, raw)) return false;
    if (!exact(p.inputs, ['away', 'home'])) return false;
    var ins = p.inputs;
    if (!['away', 'home'].every(function (side) { return ins[side] === null || wl(ins[side]); })) return false;
    /* Inputs agree with the frozen facts wherever both carry a record. */
    if (!['away', 'home'].every(function (side) {
      var f = block.facts[side];
      return ins[side] === null || !own(f, 'wins') || (f.wins === ins[side].wins && f.losses === ins[side].losses);
    })) return false;
    if (!exact(p.baseline, ['rule', 'pick']) || p.baseline.rule !== 'home-court@1' || (p.baseline.pick !== null && p.baseline.pick !== raw.home)) return false;
    if (p.abstainReason === 'SOURCE_CONFLICT') return p.pick === null;
    var expected = seasonRecordPick(ins.away, ins.home, raw);
    return p.pick === expected.pick && p.abstainReason === expected.reason;
  }

  function checkPregame(b, raw, tip, now) {
    if (b === null) return [];
    var bad = function (code) { return [{ code: code, path: 'pregame' }]; };
    if (!exact(b, ['frozenAt', 'sources', 'facts', 'researchPrediction', 'sentences'])) return bad('PREGAME_SHAPE');
    var frozen = at(b.frozenAt);
    if (!Number.isFinite(frozen)) return bad('PREGAME_TIME');
    if (!(frozen + PREGAME_MARGIN_MS <= tip)) return bad('PREGAME_NOT_BEFORE_TIPOFF');
    if (frozen > now) return bad('PREGAME_FROM_THE_FUTURE');
    if (!sources(b.sources, frozen, raw)) return bad('PREGAME_SOURCES');
    if (!exact(b.facts, ['away', 'home'], ['venue']) || !teamFacts(b.facts.away) || !teamFacts(b.facts.home)) return bad('PREGAME_FACTS');
    if (own(b.facts, 'venue') && !(exact(b.facts.venue, ['name', 'city']) && text(b.facts.venue.name) && text(b.facts.venue.city))) return bad('PREGAME_VENUE');
    if (!prediction(b.researchPrediction, raw, b, tip, Math.min(now, frozen))) return bad('PREGAME_PREDICTION');
    if (!sentences(b)) return bad('PREGAME_SENTENCE');
    return [];
  }

  function settle(pick, winner) { return pick === null ? 'ABSTAIN' : pick === winner ? 'HIT' : 'MISS'; }
  function checkPostgame(b, raw, tip, now, pre) {
    if (b === null) return [];
    var bad = function (code) { return [{ code: code, path: 'postgame' }]; };
    if (!exact(b, ['generatedAt', 'receiptRef', 'sources', 'facts', 'predictionCheck', 'sentences'])) return bad('POSTGAME_SHAPE');
    var made = at(b.generatedAt);
    if (!Number.isFinite(made) || !(made > tip)) return bad('POSTGAME_TIME');
    if (made > now) return bad('POSTGAME_FROM_THE_FUTURE');
    /* The original pinned receipt id of site/data/results/<id>.json, either form; never rewritten.
       The build also requires it to equal that result's receiptRef. */
    var receipt = typeof b.receiptRef === 'string' && /^(MAG-AUTO|NBA)-(\d{10})-R\d{1,3}$/.exec(b.receiptRef);
    if (!receipt || receipt[2] !== raw.nbaGameId) return bad('POSTGAME_RECEIPT');
    if (!sources(b.sources, made, raw)) return bad('POSTGAME_SOURCES');
    var f = b.facts;
    if (!exact(f, ['final', 'decisiveQuarter', 'biggestLead', 'differentials'])) return bad('POSTGAME_FACTS');
    var fin = f.final;
    if (!exact(fin, ['away', 'home', 'winner']) || !count(fin.away) || !count(fin.home) || fin.away === fin.home ||
        fin.winner !== (fin.away > fin.home ? raw.away : raw.home)) return bad('POSTGAME_FINAL');
    var q = f.decisiveQuarter;
    if (q !== null && !(exact(q, ['period', 'away', 'home', 'team', 'margin']) && Number.isSafeInteger(q.period) && q.period >= 1 && q.period <= 4 &&
        count(q.away) && count(q.home) && q.away <= fin.away && q.home <= fin.home && q.team === fin.winner &&
        q.margin === (fin.winner === raw.away ? q.away - q.home : q.home - q.away) && q.margin > 0)) return bad('POSTGAME_QUARTER');
    if (f.biggestLead !== null && !(exact(f.biggestLead, ['away', 'home']) && count(f.biggestLead.away) && count(f.biggestLead.home))) return bad('POSTGAME_LEAD');
    var seen = {};
    if (!Array.isArray(f.differentials) || f.differentials.length > 3 || !f.differentials.every(function (d, i) {
      var ok = exact(d, ['stat', 'away', 'home', 'leader', 'diff']) && STATS.indexOf(d.stat) !== -1 && !seen[d.stat] &&
        count(d.away) && count(d.home) && d.away !== d.home && d.leader === (d.away > d.home ? raw.away : raw.home) &&
        d.diff === Math.abs(d.away - d.home) && (i === 0 || f.differentials[i - 1].diff >= d.diff);
      seen[d.stat] = true;
      return ok;
    })) return bad('POSTGAME_DIFFERENTIALS');
    var c = b.predictionCheck, p = pre && pre.researchPrediction;
    if (!exact(c, ['status', 'pick', 'winner', 'baseline']) || c.winner !== fin.winner) return bad('POSTGAME_CHECK');
    if (!p) {
      /* No valid frozen pregame prediction on this page: nothing may be scored. */
      if (c.status !== 'NO_PREGAME_PREDICTION' || c.pick !== null || c.baseline !== null) return bad('POSTGAME_CHECK_WITHOUT_PREDICTION');
    } else {
      if (c.pick !== p.pick || c.status !== settle(p.pick, fin.winner)) return bad('POSTGAME_CHECK');
      if (!exact(c.baseline, ['pick', 'status']) || c.baseline.pick !== p.baseline.pick || c.baseline.status !== settle(p.baseline.pick, fin.winner)) return bad('POSTGAME_CHECK_BASELINE');
    }
    if (!sentences(b)) return bad('POSTGAME_SENTENCE');
    return [];
  }

  /** { envelope: [problems], pregame: [problems], postgame: [problems] } */
  function validate(raw, opts) {
    opts = opts || {};
    var now = opts.now == null ? Date.now() : at(opts.now);
    var isTeam = opts.isTeam || (root.MOSPORT_TEAMS ? function (c) { return !!root.MOSPORT_TEAMS.get(c); } : function (c) { return /^[A-Z]{3}$/.test(c); });
    var out = { envelope: [], pregame: [], postgame: [] };
    function env(code) { out.envelope.push({ code: code, path: '' }); return out; }
    if (!Number.isFinite(now)) return env('NO_CLOCK');
    /* Founder L2 2026-11-29 covers template copy only. EDITORIAL (free text, approval not recorded in
       this schema) is not public: the whole file is refused, so none of its text can ship. */
    if (raw && raw.origin === 'EDITORIAL') return env('EDITORIAL_NOT_PUBLIC');
    if (!exact(raw, ['schema', 'nbaGameId', 'away', 'home', 'tipoffAt', 'origin', 'authority', 'pregame', 'postgame'])) return env('SHAPE');
    if (raw.schema !== SCHEMA) return env('SCHEMA');
    if (typeof raw.nbaGameId !== 'string' || !/^00[246]\d{7}$/.test(raw.nbaGameId)) return env('GAME_ID');
    if (typeof raw.away !== 'string' || typeof raw.home !== 'string' || raw.away === raw.home || !isTeam(raw.away) || !isTeam(raw.home)) return env('TEAMS');
    var tip = at(raw.tipoffAt);
    if (!Number.isFinite(tip)) return env('TIPOFF');
    if (raw.origin !== 'TEMPLATE_V1') return env('ORIGIN');
    if (raw.authority !== AUTHORITY) return env('AUTHORITY');
    if (raw.pregame === null && raw.postgame === null) return env('EMPTY');
    out.pregame = checkPregame(raw.pregame, raw, tip, now);
    out.postgame = checkPostgame(raw.postgame, raw, tip, now, out.pregame.length ? null : raw.pregame);
    return out;
  }

  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  /* Founder 2026-12-01: B's own research prediction, Hit/Miss check, decisive quarter, largest lead and
     team-stat differentials are not shown, even when an older valid file still carries them. Only lines
     bound to other facts reach the view; those fields never enter the view model. */
  var LEGACY_B = /^(?:researchPrediction|predictionCheck|facts\.(?:decisiveQuarter|biggestLead|differentials))(?:\.|$)/;
  function copySentences(list) {
    return list.filter(function (s) { return !s.bindings.some(function (b) { return LEGACY_B.test(b); }); })
      .map(function (s) { return { id: s.id, en: s.en, zh: s.zh }; });
  }

  /** Public view model, or null when nothing in the file may be shown. */
  function view(raw, opts) {
    var v = validate(raw, opts);
    if (v.envelope.length) return null;
    var pre = raw.pregame && !v.pregame.length ? raw.pregame : null;
    var post = raw.postgame && !v.postgame.length ? raw.postgame : null;
    if (!pre && !post) return null;
    return {
      nbaGameId: raw.nbaGameId, away: raw.away, home: raw.home, tipoffAt: raw.tipoffAt, origin: raw.origin,
      pregame: pre ? {
        frozenAt: pre.frozenAt, sources: clone(pre.sources),
        facts: { away: clone(pre.facts.away), home: clone(pre.facts.home), venue: clone(pre.facts.venue) || null },
        sentences: copySentences(pre.sentences)
      } : null,
      postgame: post ? {
        generatedAt: post.generatedAt, receiptRef: post.receiptRef, sources: clone(post.sources),
        final: clone(post.facts.final),
        sentences: copySentences(post.sentences)
      } : null
    };
  }

  /** The published copy: the same file with an invalid block set to null (never edited). */
  function publishable(raw, opts) {
    var v = validate(raw, opts);
    if (v.envelope.length) return { file: null, problems: v.envelope };
    var pre = raw.pregame !== null && !v.pregame.length, post = raw.postgame !== null && !v.postgame.length;
    if (!pre && !post) return { file: null, problems: v.pregame.concat(v.postgame) };
    var file = clone(raw);
    if (!pre) file.pregame = null;
    if (!post) file.postgame = null;
    return { file: file, pregame: pre, postgame: post, problems: v.pregame.concat(v.postgame) };
  }

  /* ---- Founder-approved EDITORIAL originals (mosport-b/public-editorial@1), separate from the template file.
     The build publishes one only for a game in site/data/editorial-allowlist.json whose every article matches its
     pinned sha256; the browser re-checks those digests from the build index. Text is shown as written, never edited.
     A win probability or percent chance is refused outright (season W-L wording such as 勝率 / win rate is allowed). */
  var EDITORIAL_SCHEMA = 'mosport-b/public-editorial@1';
  var DESK_IDS = ['season-record', 'turnovers', 'second-chance'];
  var EDITORIAL_FORBIDDEN = /[%％‰]|\bodds\b|\bwin(?:ning)?\s+(?:probabilit|chance)|\bchances?\s+(?:of|to)\s+win|\bprobability\s+of\s+winning|\bper\s*-?\s*cent\b|勝算|賠率|獲勝機率|贏球機率|勝出機率|致勝機率|\d+\s*成把握/i;
  function editorialText(s, max) {
    return typeof s === 'string' && s.trim().length > 0 && s.length <= max && !EDITORIAL_FORBIDDEN.test(s) && !EDITORIAL_FORBIDDEN.test(s.normalize('NFKC'));
  }
  function editorialCopy(x) {
    return exact(x, ['title', 'body']) && editorialText(x.title, 300) && Array.isArray(x.body) && x.body.length > 0 && x.body.length <= 20 &&
      x.body.every(function (p) { return editorialText(p, 3000); });
  }
  function editorialArticle(a, deskId, now) {
    if (!exact(a, deskId ? ['id', 'zh', 'en'] : ['zh', 'en'], ['preparedAt'])) return false;
    if (deskId && a.id !== deskId) return false;
    if (own(a, 'preparedAt') && !(Number.isFinite(at(a.preparedAt)) && at(a.preparedAt) <= now)) return false;
    return editorialCopy(a.zh) && editorialCopy(a.en);
  }
  function editorialDesks(list, now) {
    return Array.isArray(list) && list.length === 3 && list.every(function (d, i) { return editorialArticle(d, DESK_IDS[i], now); });
  }
  /** [[key, article]] in display order, e.g. ['pregame.main', {...}], ['postgame.desks.turnovers', {...}]. */
  function editorialArticles(raw) {
    var e = raw.editorial, out = [];
    if (e.pregame) { out.push(['pregame.main', e.pregame.main]); e.pregame.desks.forEach(function (d) { out.push(['pregame.desks.' + d.id, d]); }); }
    if (e.postgame) { out.push(['postgame.overall', e.postgame.overall]); e.postgame.desks.forEach(function (d) { out.push(['postgame.desks.' + d.id, d]); }); }
    return out;
  }
  /** Problems for an editorial file; [] when it may be considered (the allowlist and digests are checked by the caller). */
  function validateEditorial(raw, opts) {
    opts = opts || {};
    var now = opts.now == null ? Date.now() : at(opts.now);
    var bad = function (code) { return [{ code: code, path: 'editorial' }]; };
    if (!Number.isFinite(now)) return bad('NO_CLOCK');
    if (!exact(raw, ['schema', 'nbaGameId', 'editorial']) || raw.schema !== EDITORIAL_SCHEMA) return bad('EDITORIAL_SHAPE');
    if (typeof raw.nbaGameId !== 'string' || !/^00[246]\d{7}$/.test(raw.nbaGameId)) return bad('GAME_ID');
    var e = raw.editorial;
    if (!exact(e, ['pregame', 'postgame']) || (e.pregame === null && e.postgame === null)) return bad('EDITORIAL_SHAPE');
    if (e.pregame !== null && !(exact(e.pregame, ['main', 'desks']) && editorialArticle(e.pregame.main, null, now) && editorialDesks(e.pregame.desks, now))) return bad('EDITORIAL_PREGAME');
    if (e.postgame !== null && !(exact(e.postgame, ['overall', 'desks']) && editorialArticle(e.postgame.overall, null, now) && editorialDesks(e.postgame.desks, now))) return bad('EDITORIAL_POSTGAME');
    return [];
  }
  /** The editorial view, or null. digests: { key: sha256 } from the build index; every article must match. */
  function editorialView(raw, digests, opts) {
    if (validateEditorial(raw, opts).length || !digests || typeof digests !== 'object') return null;
    var C = typeof module !== 'undefined' && module.exports ? require('../contracts/contracts.js') : root.MOSPORT_CONTRACTS;
    var list = editorialArticles(raw);
    if (list.length !== Object.keys(digests).length) return null;
    for (var i = 0; i < list.length; i++) {
      if (!own(digests, list[i][0]) || digests[list[i][0]] !== C.sha256(C.canonical(list[i][1]))) return null;
    }
    return clone(raw.editorial);
  }

  var api = { SCHEMA: SCHEMA, AUTHORITY: AUTHORITY, STATS: STATS, FORBIDDEN: FORBIDDEN, PREGAME_MARGIN_MS: PREGAME_MARGIN_MS,
    validate: validate, view: view, publishable: publishable, safeUrl: safeUrl, sourceKind: sourceKind, builtUrl: builtUrl,
    SOURCE_KINDS: SOURCE_KINDS, NBA_STANDINGS_URL: NBA_STANDINGS_URL, ESPN_STANDINGS_URL: ESPN_STANDINGS_URL, INTERNAL_RECORDS: INTERNAL_RECORDS, seasonRecordPick: seasonRecordPick,
    EDITORIAL_SCHEMA: EDITORIAL_SCHEMA, EDITORIAL_FORBIDDEN: EDITORIAL_FORBIDDEN, validateEditorial: validateEditorial, editorialArticles: editorialArticles, editorialView: editorialView };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MOSPORT_PUBLIC_ANALYSIS = api;
})(typeof window !== 'undefined' ? window : globalThis);
