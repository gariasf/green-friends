import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

import { RELAY_URL } from '../../src/core/sync';

const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');

test('the page may reach the relay it reads from, and no other origin', () => {
  expect(headers).toContain(`connect-src 'self' ${RELAY_URL};`);
});

test('no page runs a script written into it', () => {
  const pages = ['index.html', 'app/index.html', 'public/privacy.html', 'public/support.html'];
  for (const page of pages) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
    const inline = html.match(/<script(?![^>]*\b(?:src=|type="application\/ld\+json"))[^>]*>/g);
    expect(inline, page).toBeNull();
  }
});
