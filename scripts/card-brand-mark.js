'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { resolveLogo } = require('../site/js/assets/registry');

function brandMarkUrl(siteRoot) {
  const registry = JSON.parse(fs.readFileSync(path.join(siteRoot, 'data/asset-registry.json'), 'utf8'));
  const mark = resolveLogo(registry, 'brand-mark', { mode: 'production', theme: 'dark' });
  if (mark.status !== 'ACTIVE' || mark.rights !== 'OWNED') {
    throw Error('CARD_BRAND_MARK_INELIGIBLE');
  }
  const file = path.resolve(siteRoot, mark.src);
  fs.accessSync(file, fs.constants.R_OK);
  return pathToFileURL(file).href;
}

module.exports = { brandMarkUrl };
