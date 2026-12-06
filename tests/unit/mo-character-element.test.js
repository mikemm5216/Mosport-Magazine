/* <mo-character> at the custom-element level (js/components.js), with the real registry and character data.
   The shim only records attributes, dataset and innerHTML; no browser layout runs. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '../..');
const registry = require('../../site/js/assets/registry.js');
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/asset-registry.json'), 'utf8'));
const CH = require('../../site/js/pages/mosport-characters.js');

function element(reg = REG) {
  const classes = {};
  class ElementShim {
    constructor() { this.attrs = {}; this.dataset = {}; this.innerHTML = ''; this.classList = { add() {} }; }
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; }
    querySelector() { return { addEventListener() {} }; }
  }
  const window = { MOSPORT_REGISTRY: registry, MOSPORT_REG: reg, MOSPORT_CONFIG: { mode: 'production' }, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const context = vm.createContext({ window, HTMLElement: ElementShim, document: { documentElement: { lang: 'zh-Hant', dataset: { theme: 'light' } } },
    location: { search: '' }, customElements: { define: (name, cls) => { classes[name] = cls; } } });
  for (const file of ['site/js/pages/mosport-characters.js', 'site/js/components.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
  return attrs => { const el = new classes['mo-character'](); Object.assign(el.attrs, attrs); el.render(); return el; };
}

test('player avatar: ID and number work in MOSPORT colours, without jersey or trim', () => {
  const make = element();
  const el = make({ name: 'player', 'player-id': '1630178', number: '23' });
  assert.equal(el.dataset.recolor, 'team');
  assert.equal(el.innerHTML, CH.svg('player', null, null, '23', '1630178'));
  assert.notEqual(el.innerHTML, CH.svg('player', null, null, null, '1630178'), 'the number is drawn');
  assert.notEqual(make({ name: 'player', 'player-id': 'another' }).innerHTML, make({ name: 'player', 'player-id': '1630178' }).innerHTML);
  assert.equal(make({ name: 'player', number: '7' }).innerHTML, CH.svg('player', null, null, '7'));
});

test('without ID, number or colours, and for other characters given a number, the registered file is shown', () => {
  const make = element();
  assert.match(make({ name: 'player' }).innerHTML, /^<img src="assets\/characters\/v5\/player\.svg"/);
  assert.match(make({ name: 'fan', number: '23' }).innerHTML, /^<img src="assets\/characters\/v5\/fan\.svg"/);
  const fan = make({ name: 'fan', jersey: '#860038', trim: '#FDBB30', number: '23' });
  assert.equal(fan.innerHTML, CH.svg('fan', '#860038', '#FDBB30'), 'number ignored on a channel character');
});

test('after a rollback to pixel-v3 the drawn v5 data is not used: the v3 file is shown', () => {
  const back = JSON.parse(JSON.stringify(REG)); back.logos['character-fan'].activeVersion = 'pixel-v3';
  const el = element(back)({ name: 'fan', jersey: '#860038', trim: '#FDBB30' });
  assert.match(el.innerHTML, /^<img src="assets\/characters\/fan\.svg"/);
  assert.equal(el.dataset.recolor, undefined);
});

test('an unknown or unapproved character renders nothing', () => {
  const make = element();
  assert.equal(make({ name: 'lebron', 'player-id': '2544' }).innerHTML, '');
  const off = JSON.parse(JSON.stringify(REG)); off.logos['character-player'].versions.forEach(v => { v.provenance.approvedBy = null; v.rights.status = 'UNVERIFIED'; });
  assert.equal(element(off)({ name: 'player', 'player-id': '1', number: '1' }).innerHTML, '');
});
