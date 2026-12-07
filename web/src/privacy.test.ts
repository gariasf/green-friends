import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

import { ENVELOPE_FIELDS, EVENT_FIELDS } from '../../src/core/allowlist';

const policy = readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8');

test('the privacy policy names every event and field the collector takes, and nothing else', () => {
  const allowed = new Set([
    ...Object.keys(ENVELOPE_FIELDS),
    ...Object.entries(EVENT_FIELDS).flatMap(([name, fields]) => [name, ...Object.keys(fields)]),
  ]);
  const named = new Set([...policy.matchAll(/<code>([^<]*)<\/code>/g)].map(([, code]) => code));
  expect([...named].sort()).toEqual([...allowed].sort());
});
