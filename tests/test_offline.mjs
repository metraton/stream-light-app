// Every script, stylesheet and font the pages load is a file of this repo, so Stream Light opens with no internet.
// Run: node --test tests/test_offline.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const read = path => readFileSync(join(repo, path), 'utf8');

const htmlResources = html => [...html.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map(match => match[1]);
const cssResources = css => [...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)|@import\s+['"]([^'"]+)['"]/g)].map(match => match[1] ?? match[2]);

function assertLocalFiles(file, resources) {
    for (const resource of resources) {
        assert.doesNotMatch(resource, /^(?:[a-z]+:)?\/\//i, `${file} loads ${resource} from another host`);
        assert.ok(existsSync(join(repo, dirname(file), resource)), `${file} loads ${resource}, which is not in the repo`);
    }
}

test('the check sees a CDN script, a remote stylesheet and a remote font', () => {
    assert.deepEqual(htmlResources('<script src="https://cdn.x/p.js"></script><link rel="stylesheet" href="//f.x/a.css">'), ['https://cdn.x/p.js', '//f.x/a.css']);
    assert.deepEqual(cssResources('src: url(https://f.x/a.woff2)'), ['https://f.x/a.woff2']);
});

test('the pages load only files of the repo', () => {
    assert.ok(htmlResources(read('index.html')).length >= 5);
    for (const page of ['index.html', 'monitor/index.html']) assertLocalFiles(page, htmlResources(read(page)));
});

test('the stylesheets load only files of the repo', () => {
    assert.equal(cssResources(read('vendor/fredoka/fredoka.css')).length, 3);
    for (const sheet of ['panel.css', 'vendor/fredoka/fredoka.css']) assertLocalFiles(sheet, cssResources(read(sheet)));
});

test('no module of the app names a remote host', () => {
    const modules = readdirSync(join(repo, 'js'), { recursive: true }).filter(name => name.endsWith('.js'));
    for (const name of modules) assert.doesNotMatch(read(join('js', name)), /https?:\/\/(?!localhost|127\.0\.0\.1)/, name);
});
