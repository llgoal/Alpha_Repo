// The page and its script files.
// Run with: node --test music-sheet-player/tests/*.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

// Browsers keep a script for good under its ?v= address, so a changed file
// with the old version would never reach them.
test('every script is asked for by its current version', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const found = [...html.matchAll(/([\w-]+\.js)\?v=([0-9a-f]+)/g)].map(m => [m[1], m[2]]);
  assert.deepStrictEqual(found.map(f => f[0]).sort(), ['expression.js', 'marks.js', 'omr.js', 'order.js', 'piano-samples.js', 'player.js']);
  for (const [file, version] of found) {
    const sha = crypto.createHash('sha1').update(fs.readFileSync(path.join(root, file))).digest('hex');
    assert.strictEqual(version, sha.slice(0, 8), `${file} changed: put ?v=${sha.slice(0, 8)} in index.html`);
  }
});
