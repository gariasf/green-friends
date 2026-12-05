import { expect, test } from 'vitest';

import { route } from './route';

test('a fragment leads to Today, the Garden, or a plant and its Care Guide pages', () => {
  expect(route('')).toEqual({ tab: 'today' });
  expect(route('#/')).toEqual({ tab: 'today' });
  expect(route('#/garden')).toEqual({ tab: 'garden' });
  expect(route('#/plant/abc-1')).toEqual({ tab: 'plant', id: 'abc-1', view: { page: 'plant' } });
  expect(route('#/plant/abc-1/guide')).toEqual({
    tab: 'plant',
    id: 'abc-1',
    view: { page: 'guide' },
  });
  expect(route('#/plant/abc-1/symptoms')).toEqual({
    tab: 'plant',
    id: 'abc-1',
    view: { page: 'symptoms' },
  });
  expect(route('#/plant/abc-1/symptom/brown-tips')).toEqual({
    tab: 'plant',
    id: 'abc-1',
    view: { page: 'symptom', symptomId: 'brown-tips' },
  });
});

test('anything else, a Pairing link among it, leads to Today', () => {
  expect(route('#/plant/abc-1/nowhere')).toEqual({ tab: 'today' });
  expect(route('#/plant/')).toEqual({ tab: 'today' });
  expect(route('#k=AAEC')).toEqual({ tab: 'today' });
});
