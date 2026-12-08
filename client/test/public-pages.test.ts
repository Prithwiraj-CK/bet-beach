import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// The live site's content security policy allows scripts only from files, so a script written inside a page never runs.
test('no public page has a script written inside it', () => {
  const dir = new URL('../public/', import.meta.url);
  const pages = readdirSync(dir).filter((f) => f.endsWith('.html'));
  assert.ok(pages.includes('numbers.html'));
  for (const page of pages) {
    const html = readFileSync(new URL(page, dir), 'utf8');
    for (const [, attrs, body] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      assert.match(attrs, /\ssrc=/, `${page} has an inline script`);
      assert.equal(body.trim(), '', page);
    }
    assert.doesNotMatch(html, /\son[a-z]+="/, `${page} has an inline event handler`);
  }
});
