'use strict';

// Offline preview against the same public release gate as Reader V3 and #144.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { build } = require('./build-public-release.js');
const { previewPlatformCopy } = require('./daily-social-columns.js');

function readPublishedEvidence(site) {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(site, 'js/production-config.js'), 'utf8'), sandbox);
  const config = sandbox.window.MOSPORT_CONFIG;
  const index = config.publicAnalysis;
  // Only the frozen season records travel from the pregame analysis. Its researchPrediction pick does not: the
  // copy shows a pick or a HIT/MISS only for an official engine pick, and the public release carries none.
  const records = new Map();
  for (const [id, flags] of Object.entries(index)) {
    if (!flags.pregame) continue;
    const doc = JSON.parse(fs.readFileSync(path.join(site, 'data', 'analysis', id + '.json'), 'utf8'));
    const inputs = doc.pregame?.researchPrediction?.inputs;
    if (inputs) records.set(id, inputs);
  }
  return { editions: new Map([...config.editions, ...config.seasonEditions].map(edition => [edition.id, edition])),
    index, records, boxes: config.gameBoxes };
}

function buildCaptionEvidence() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-social-copy-'));
  try {
    const site = path.join(tmp, 'site');
    build(site, { readerV3Home: true });
    return readPublishedEvidence(site);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function previewReport(reportPath) {
  return previewPlatformCopy(JSON.parse(fs.readFileSync(reportPath, 'utf8')), buildCaptionEvidence());
}

if (require.main === module) {
  if (process.argv.length !== 3) throw Error('Usage: node scripts/preview-daily-social-copy.js <daily-report.json>');
  console.log(JSON.stringify(previewReport(process.argv[2]), null, 2));
}
module.exports = { previewReport, buildCaptionEvidence };
