'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { weightedLength } = require('../../scripts/x-text.js');
const { authorizationHeader, percentEncode } = require('../../scripts/x-oauth1.js');

test('X weighted length: Latin is 1, CJK is 2, URLs are 23', () => {
  assert.equal(weightedLength('abc'), 3);
  assert.equal(weightedLength('賽'), 2);
  assert.equal(weightedLength('https://www.mosport.app/daily.html?date=2026-11-29'), 23);
  assert.equal(
    weightedLength('MOSPORT daily report · 2026-11-29\nhttps://www.mosport.app/daily.html?date=2026-11-29'),
    weightedLength('MOSPORT daily report · 2026-11-29\n') + 23
  );
  assert.ok(weightedLength('a'.repeat(280)) === 280);
  assert.ok(weightedLength('a'.repeat(281)) === 281);
});

test('OAuth 1.0a signature is stable for a fixed nonce and timestamp', () => {
  const a = authorizationHeader({
    method: 'POST',
    url: 'https://api.x.com/2/tweets',
    consumerKey: 'ck',
    consumerSecret: 'cs',
    token: 'at',
    tokenSecret: 'ats',
    nonce: 'n',
    timestamp: 1000
  });
  const b = authorizationHeader({
    method: 'POST',
    url: 'https://api.x.com/2/tweets',
    consumerKey: 'ck',
    consumerSecret: 'cs',
    token: 'at',
    tokenSecret: 'ats',
    nonce: 'n',
    timestamp: 1000
  });
  assert.equal(a.header, b.header);
  assert.match(a.header, /^OAuth /);
  assert.match(a.header, /oauth_signature="/);
  assert.equal(percentEncode('a b'), 'a%20b');
});
