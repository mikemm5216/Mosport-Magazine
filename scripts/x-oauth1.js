/* OAuth 1.0a user-context request signing for X API v2.
 * Official create-post security still includes UserToken (HTTP scheme "OAuth"):
 * https://docs.x.com/x-api/posts/create-post
 * https://docs.x.com/fundamentals/authentication/oauth-1-0a/overview
 * Never logs secrets. JSON bodies are not included in the signature base string.
 */
'use strict';
const crypto = require('node:crypto');

function percentEncode(s) {
  return encodeURIComponent(String(s)).replace(/[!'()*]/g, c =>
    '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function authorizationHeader(opts) {
  const method = String(opts.method || 'POST').toUpperCase();
  const url = new URL(opts.url);
  const baseUrl = url.origin + url.pathname;
  const oauth = {
    oauth_consumer_key: opts.consumerKey,
    oauth_nonce: opts.nonce || crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(opts.timestamp || Math.floor(Date.now() / 1000)),
    oauth_token: opts.token,
    oauth_version: '1.0'
  };
  const params = { ...oauth };
  url.searchParams.forEach((v, k) => { params[k] = v; });
  const paramStr = Object.keys(params).sort()
    .map(k => percentEncode(k) + '=' + percentEncode(params[k])).join('&');
  const base = method + '&' + percentEncode(baseUrl) + '&' + percentEncode(paramStr);
  const key = percentEncode(opts.consumerSecret) + '&' + percentEncode(opts.tokenSecret);
  oauth.oauth_signature = crypto.createHmac('sha1', key).update(base).digest('base64');
  const header = 'OAuth ' + [
    'oauth_consumer_key', 'oauth_nonce', 'oauth_signature',
    'oauth_signature_method', 'oauth_timestamp', 'oauth_token', 'oauth_version'
  ].map(k => percentEncode(k) + '="' + percentEncode(oauth[k]) + '"').join(', ');
  return { header, signatureBase: base, nonce: oauth.oauth_nonce, timestamp: oauth.oauth_timestamp };
}

module.exports = { percentEncode, authorizationHeader };
