import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root = new URL('../app/fonts/', import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const manifest = JSON.parse(read('sources.json'));
const blob = bytes => createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
const expected = {
  geist: ['Geist Variable', '--font-geist-sans', '100 900'],
  'geist-mono': ['Geist Mono Variable', '--font-geist-mono', '100 900'],
  manrope: ['Manrope Variable', '--font-manrope', '200 800'],
  montserrat: ['Montserrat Variable', '--font-montserrat', '100 900'],
};
test('offline fonts are original, complete WOFF2 assets with pinned licenses and subset definitions', () => {
  assert.equal(manifest.license, 'OFL-1.1');
  assert.equal(manifest.asset_count, 22);
  assert.equal(manifest.assets.length, manifest.asset_count);
  assert.equal(manifest.assets.reduce((n, a) => n + a.size, 0), manifest.asset_bytes);
  assert.equal(new Set(manifest.assets.map(a => a.path)).size, 22);
  assert.deepEqual(manifest.families.map(f => f.id).sort(), Object.keys(expected).sort());
  for (const f of manifest.families) {
    const cssBytes = read(f.id + '/wght.css');
    const licenseBytes = read(f.id + '/LICENSE');
    const css = cssBytes.toString('utf8');
    assert.equal(blob(cssBytes), f.css_git_blob);
    assert.equal(blob(licenseBytes), f.license_git_blob);
    assert.match(licenseBytes.toString('utf8'), /SIL OPEN FONT LICENSE Version 1\.1/);
    assert.doesNotMatch(css, /https?:\/\/|@import|url\((?!\.\/files\/)/);
    const rows = manifest.assets.filter(a => a.family === f.id);
    const refs = [...css.matchAll(/url\(\.\/(files\/[a-z0-9-]+\.woff2)\)/g)].map(m => f.id + '/' + m[1]).sort();
    assert.deepEqual(refs, rows.map(a => a.path).sort());
    assert.deepEqual(readdirSync(new URL(f.id + '/files/', root)).sort(), rows.map(a => a.path.split('/').at(-1)).sort());
    assert.ok(rows.some(a => a.subset === 'latin') && rows.some(a => a.subset === 'latin-ext'));
    for (const row of rows) {
      assert.match(row.path, /^[a-z-]+\/files\/[a-z0-9-]+\.woff2$/);
      const data = read(row.path);
      assert.equal(data.length, row.size);
      assert.equal(data.subarray(0, 4).toString('ascii'), 'wOF2');
      assert.equal(blob(data), row.git_blob);
    }
    assert.equal((css.match(/unicode-range:/g) ?? []).length, rows.length);
    assert.equal((css.match(/font-display: swap;/g) ?? []).length, rows.length);
    assert.equal((css.match(/font-style: normal;/g) ?? []).length, rows.length);
    assert.ok(css.includes("font-family: '" + expected[f.id][0] + "';"));
    assert.ok(css.includes('font-weight: ' + expected[f.id][2] + ';'));
  }
});
test('root layout uses local fonts and preserves all canonical typography variables', () => {
  const layout = readFileSync(new URL('../app/layout.tsx', import.meta.url), 'utf8');
  const css = read('motil-fonts.css').toString('utf8');
  assert.doesNotMatch(layout, /next\/font\/google/);
  assert.match(layout, /import '\.\/fonts\/motil-fonts\.css'/);
  assert.match(layout, /className="motil-local-fonts scroll-smooth"/);
  assert.doesNotMatch(css, /https?:\/\//);
  for (const [id, [name, variable]] of Object.entries(expected)) {
    assert.ok(css.includes("@import './" + id + "/wght.css';"));
    assert.ok(css.includes(variable + ": '" + name + "'"));
  }
});
