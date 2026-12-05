import { NO_SCHEDULE } from '../core/plants';
import {
  calendarItemWords,
  causeFactLine,
  causesIntro,
  dayLabel,
  defaultScheduleLine,
  dueLine,
  entries,
  feedLine,
  lightLabel,
  lightWords,
  namesLine,
  nextCareLine,
  nextCareWhen,
  noPlantCalled,
  notDryYetLine,
  npkNote,
  plantsInCare,
  plantsNeedYou,
  plural,
  scientificBeneath,
  scheduleLine,
  seasonLine,
  sentence,
  symptomNote,
  syncedAgo,
  tileLine,
  tileValue,
  whoseSchedule,
  yourSchedule,
} from './words';

describe('Plant screen tiles', () => {
  const today = '2026-09-28';
  it('say which way they count, the unit apart from the number', () => {
    expect(tileValue({ state: 'upcoming', dueOn: '2026-09-29' }, today)).toEqual([
      { before: 'in', value: '1', after: 'd' },
      'due in 1\u00a0day',
    ]);
    expect(tileValue({ state: 'upcoming', dueOn: '2028-03-07' }, today)[0]).toEqual({
      before: 'in',
      value: '17',
      after: 'mo',
    });
    expect(tileValue({ state: 'due', dueOn: '2026-09-23', daysOverdue: 5 }, today)).toEqual([
      { value: '5', after: 'd overdue' },
      '5\u00a0days overdue',
    ]);
    expect(tileValue({ state: 'due', dueOn: today, daysOverdue: 0 }, today)[0]).toEqual({
      value: 'Today',
    });
  });

  it('say the next day while upcoming, the last one once Due', () => {
    expect(tileLine({ state: 'upcoming', dueOn: '2026-09-29' }, '2026-09-22', today)).toMatch(
      /^Tue, Sep 29$/,
    );
    expect(tileLine({ state: 'upcoming', dueOn: '2028-03-07' }, undefined, today)).toBe(
      'Mar 7, 2028',
    );
    expect(
      tileLine({ state: 'due', dueOn: '2026-09-23', daysOverdue: 5 }, '2026-08-24', today),
    ).toBe('Last Aug 24');
  });
});

describe('dueLine', () => {
  it('says what is Overdue, then what is Due today', () => {
    expect(dueLine([{ type: 'fertilize', dueOn: '2026-09-20', daysOverdue: 6 }])).toBe(
      'Fertilize overdue',
    );
    expect(dueLine([{ type: 'water', dueOn: '2026-09-26', daysOverdue: 0 }])).toBe(
      'Water due today',
    );
    expect(
      dueLine([
        { type: 'water', dueOn: '2026-09-26', daysOverdue: 0 },
        { type: 'fertilize', dueOn: '2026-09-20', daysOverdue: 6 },
        { type: 'repot', dueOn: '2026-09-25', daysOverdue: 1 },
      ]),
    ).toBe('Fertilize, Repot overdue · Water due today');
  });
});

describe('Care Guide lines', () => {
  it('says a seasonal schedule in one line', () => {
    expect(scheduleLine({ growing: 7, dormant: 14 })).toBe(
      'every 7\u00a0days, every 14\u00a0days in the Dormant season',
    );
    expect(scheduleLine({ growing: 30, dormant: null })).toBe(
      'every 30\u00a0days, paused in the Dormant season',
    );
    expect(scheduleLine({ growing: null, dormant: null })).toBe('no schedule');
    // A garden Growing all year has no Dormant season to mention.
    expect(scheduleLine({ growing: 7, dormant: 14 }, true)).toBe('every 7\u00a0days');
  });

  it('says the Season, and until when it is Dormant', () => {
    expect(seasonLine({ season: 'growing', startsOn: '2026-03-01' }, '2026-09-22')).toBe(
      'Growing season',
    );
    expect(seasonLine({ season: 'growing', startsOn: null }, '2026-09-22')).toBe(
      'Growing all year',
    );
    expect(
      seasonLine(
        { season: 'dormant', startsOn: '2026-11-01', resumesOn: '2027-03-01' },
        '2026-11-20',
      ),
    ).toMatch(/^Dormant season, until Mar 1(, 2027)?$/);
  });

  it('says what the Care Log says beside a cause', () => {
    const schedule = { growing: 7, dormant: 14 };
    const season = { season: 'growing', startsOn: '2026-03-01' } as const;
    expect(
      causeFactLine({ kind: 'watering', lastOn: '2026-09-16', schedule, season }, '2026-09-22'),
    ).toBe(
      'Last watered 6\u00a0days ago. Schedule: every 7\u00a0days, every 14\u00a0days in the Dormant season',
    );
    expect(
      causeFactLine({ kind: 'watering', lastOn: '2026-09-21', schedule, season }, '2026-09-22'),
    ).toBe(
      'Last watered yesterday. Schedule: every 7\u00a0days, every 14\u00a0days in the Dormant season',
    );
    // A garden Growing all year has no Dormant season to mention (#90).
    expect(
      causeFactLine(
        {
          kind: 'watering',
          lastOn: '2026-09-16',
          schedule,
          season: { season: 'growing', startsOn: null },
        },
        '2026-09-22',
      ),
    ).toBe('Last watered 6\u00a0days ago. Schedule: every 7\u00a0days');
    expect(
      causeFactLine(
        { kind: 'fertilizing', lastOn: null, schedule: { growing: null, dormant: null }, season },
        '2026-09-22',
      ),
    ).toBe('Last fertilized: never logged. No schedule');
    expect(
      causeFactLine({ kind: 'repotting', lastOn: '2025-09-22', potSizeCm: 17 }, '2026-09-22'),
    ).toBe('Last repotted 12\u00a0months ago, in a 17 cm pot');
    expect(causeFactLine({ kind: 'repotting', lastOn: null, potSizeCm: null }, '2026-09-22')).toBe(
      'Last repotted: never logged',
    );
    expect(
      causeFactLine(
        { kind: 'season', season: { season: 'growing', startsOn: null } },
        '2026-09-22',
      ),
    ).toBe('Growing all year');
  });

  it('says how bright, then how much direct sun', () => {
    expect(lightWords({ level: 'bright-indirect', directSun: 'morning' })).toEqual([
      'Bright indirect light',
      'Morning sun',
    ]);
    expect(lightWords({ level: 'medium', directSun: 'none' })).toEqual([
      'Medium light',
      'No direct sun',
    ]);
    expect(lightWords({ level: 'bright-indirect', directSun: 'some' })).toEqual([
      'Bright indirect light',
      'A few hours of sun',
    ]);
  });

  it('says direct sun once, with its hours', () => {
    expect(lightWords({ level: 'direct', directSun: 'all-day' })).toEqual([
      'Full sun',
      '6 hours or more a day',
    ]);
    expect(lightWords({ level: 'direct', directSun: 'some' })).toEqual([
      'Part sun',
      '3 to 6 hours a day',
    ]);
  });

  it('says the light in one line for VoiceOver', () => {
    expect(lightLabel({ level: 'bright-indirect', directSun: 'morning' })).toBe(
      'Light: bright indirect light, morning sun',
    );
    expect(lightLabel({ level: 'direct', directSun: 'all-day' })).toBe(
      'Light: full sun, 6 hours or more a day',
    );
  });

  it('explains N-P-K beneath a fertilizer that names it', () => {
    expect(npkNote('Balanced liquid fertilizer (N-P-K roughly 1-1-1)')).toMatch(/nitrogen/);
    expect(npkNote('No fertilizer')).toBeNull();
  });

  it('leaves the ratio to the Fertilizer card, which explains it', () => {
    const profile = {
      fertilizer: {
        type: 'Balanced liquid fertilizer (N-P-K roughly 3-1-2)',
        dormant: 'Stop feeding.',
      },
    } as Parameters<typeof feedLine>[0];
    expect(feedLine(profile, 'growing')).toBe('Balanced liquid fertilizer');
    expect(feedLine(profile, 'dormant')).toBe('Stop feeding.');
  });
});

describe('next care', () => {
  // A no-break space: a line may wrap before the count, never between it and its unit.
  const NBSP = '\u00a0';

  test('a count keeps its unit on its line', () => {
    expect(plural(12, 'day')).toBe(`12${NBSP}days`);
    expect(plural(1, 'plant')).toBe(`1${NBSP}plant`);
  });

  test('when, for a strip that shows the care type as its icon', () => {
    expect(nextCareWhen({ type: 'water', days: 12, paused: false })).toBe(`in 12${NBSP}days`);
    expect(nextCareWhen({ type: 'fertilize', days: 1, paused: false })).toBe('tomorrow');
    expect(nextCareWhen({ type: 'repot', days: 90, paused: false })).toBe(`in 3${NBSP}months`);
  });

  test('the whole line names the care type before when', () => {
    expect(nextCareLine({ type: 'water', days: 12, paused: false })).toBe(`Water in 12${NBSP}days`);
    expect(nextCareLine({ type: 'fertilize', days: 1, paused: false })).toBe('Fertilize tomorrow');
    expect(nextCareLine({ type: 'water', days: 40, paused: true })).toBe('Resting');
    expect(nextCareLine(null)).toBe('No schedule');
  });
});

describe('counts and names', () => {
  test('plants that Need Attention, for Today and the Daily Digest', () => {
    expect(plantsNeedYou(1)).toBe('1 plant needs you');
    expect(plantsNeedYou(4)).toBe('4 plants need you');
    expect(plantsInCare(8)).toBe('8\u00a0plants in care');
    expect(entries(1)).toBe('1\u00a0entry');
    expect(entries(4)).toBe('4\u00a0entries');
  });

  test("a Daily Digest's body lists every plant, the last after and", () => {
    expect(namesLine(['Monsti'])).toBe('Monsti');
    expect(namesLine(['Monsti', 'Figgy'])).toBe('Monsti and Figgy');
    expect(namesLine(['Monsti', 'Figgy', 'Lily'])).toBe('Monsti, Figgy and Lily');
    expect(namesLine([])).toBe('');
  });

  test('a scientific name goes beneath a name unless it repeats it', () => {
    expect(scientificBeneath('Monsti', 'Monstera deliciosa')).toBe('Monstera deliciosa');
    expect(scientificBeneath('Aloe vera', 'Aloe vera')).toBeNull();
    expect(scientificBeneath('Mystery', null)).toBeNull();
  });

  test('a search that finds nothing quotes what was typed', () => {
    expect(noPlantCalled(' ficus ')).toBe('No plant called “ficus”');
  });
});

describe('a day in the Care Log', () => {
  test('is Today or Yesterday, else a date, with its year only in another year', () => {
    expect(dayLabel('2026-09-28', '2026-09-28')).toBe('Today');
    expect(dayLabel('2026-09-27', '2026-09-28')).toBe('Yesterday');
    expect(dayLabel('2026-09-20', '2026-09-28')).toMatch(/20/);
    expect(dayLabel('2026-09-20', '2026-09-28')).not.toMatch(/2026/);
    expect(dayLabel('2025-09-20', '2026-09-28')).toMatch(/2025/);
  });
});

describe('Not dry yet', () => {
  test('says when the watering comes back', () => {
    const today = '2026-09-28';

    expect(notDryYetLine('Monsti', { state: 'upcoming', dueOn: '2026-09-30' }, today)).toBe(
      'Not dry yet: water Monsti in 2\u00a0days',
    );
    expect(notDryYetLine('Monsti', { state: 'upcoming', dueOn: '2026-09-29' }, today)).toBe(
      'Not dry yet: water Monsti tomorrow',
    );
  });

  test('names only the plant where no watering is coming', () => {
    expect(notDryYetLine('Monsti', { state: 'unscheduled' }, '2026-09-28')).toBe(
      'Not dry yet: Monsti',
    );
    expect(notDryYetLine('Monsti', undefined, '2026-09-28')).toBe('Not dry yet: Monsti');
  });
});

describe('whose schedule a plant follows', () => {
  const plant = (overrides: Partial<typeof NO_SCHEDULE>, speciesId: string | null = 'Q1') =>
    ({ ...NO_SCHEDULE, ...overrides, speciesId }) as Parameters<typeof whoseSchedule>[0];

  test("its Species', its own, or its own for the care types it overrides", () => {
    expect(whoseSchedule(plant({}))).toBe('Species schedule');
    expect(whoseSchedule(plant({ wateringGrowingDays: 7 }))).toBe('Own schedule for Water');
    expect(whoseSchedule(plant({ wateringGrowingDays: 7, repottingMonths: 12 }))).toBe(
      'Own schedule for Water and Repot',
    );
    expect(
      whoseSchedule(
        plant({ wateringGrowingDays: 7, fertilizingGrowingDays: 30, repottingMonths: 12 }),
      ),
    ).toBe('Own schedule');
  });

  test('a plant without a Species has only its own', () => {
    expect(whoseSchedule(plant({ wateringGrowingDays: 7 }, null))).toBe('Own schedule');
  });
});

describe("a Species' default, where a form leaves a care type to it", () => {
  const species = {
    ...NO_SCHEDULE,
    wateringGrowingDays: 7,
    wateringDormantDays: 14,
    fertilizingGrowingDays: 30,
    repottingMonths: 24,
  };

  test('reads as the Care Guide says it, as a sentence', () => {
    expect(defaultScheduleLine('water', species, false)).toBe(
      'Every 7\u00a0days, every 14\u00a0days in the Dormant season.',
    );
    expect(defaultScheduleLine('fertilize', species, false)).toBe(
      'Every 30\u00a0days, paused in the Dormant season.',
    );
    expect(defaultScheduleLine('repot', species, false)).toBe('Every 24\u00a0months.');
  });

  test('leaves the Dormant season out of a garden Growing all year', () => {
    expect(defaultScheduleLine('water', species, true)).toBe('Every 7\u00a0days.');
  });

  test('says so where there is none', () => {
    expect(defaultScheduleLine('water', null, false)).toBe('No schedule.');
    expect(defaultScheduleLine('repot', NO_SCHEDULE, false)).toBe('No schedule.');
  });
});

describe('Symptoms', () => {
  const symptom = {
    id: 'brown-tips',
    name: 'Brown, crispy tips',
    kind: 'plant',
    causes: [],
  } as const;

  test('a cause logged as a Note names the Symptom and the cause', () => {
    expect(symptomNote({ ...symptom, causes: [] }, 'Dry air')).toBe(
      'Brown, crispy tips: maybe dry air.',
    );
  });

  test("the causes' first line names the Care Profile where the plant has one", () => {
    expect(causesIntro(null)).toBe('The most common causes come first.');
    expect(causesIntro({ name: 'Tropical foliage' } as Parameters<typeof causesIntro>[0])).toBe(
      'The causes most likely for a tropical foliage come first.',
    );
  });

  test('a schedule beside a cause is the plant’s own words', () => {
    expect(yourSchedule({ growing: 7, dormant: null })).toBe(
      'Your schedule: every 7\u00a0days, paused in the Dormant season',
    );
  });
});

describe("Coming up's calendar, in full words", () => {
  test('says what was done, what is Due and what comes', () => {
    expect(calendarItemWords('done', 'water', 'Monsti', 0)).toBe('Watered: Monsti');
    expect(calendarItemWords('coming', 'repot', 'Monsti', 0)).toBe('Repot Monsti');
    expect(calendarItemWords('due', 'water', 'Monsti', 0)).toBe('Water Monsti, due today');
    expect(calendarItemWords('due', 'fertilize', 'Monsti', 5)).toBe(
      'Fertilize Monsti, 5\u00a0days overdue',
    );
  });
});

describe('Synced, how long ago', () => {
  const now = new Date('2026-10-14T16:00:00Z');
  const ago = (ms: number) => syncedAgo(new Date(now.getTime() - ms), now);
  it('counts minutes, then hours, then days, each rounded down', () => {
    expect(ago(59_000)).toBe('just now');
    expect(ago(60_000)).toBe('1\u00a0min ago');
    expect(ago(59 * 60_000 + 59_000)).toBe('59\u00a0min ago');
    expect(ago(60 * 60_000)).toBe('1\u00a0h ago');
    expect(ago(24 * 60 * 60_000 - 1)).toBe('23\u00a0h ago');
    expect(ago(24 * 60 * 60_000)).toBe('1\u00a0day ago');
    expect(ago(9 * 24 * 60 * 60_000)).toBe('9\u00a0days ago');
  });
  it("takes the status file's ISO string, and a clock behind the relay's reads as just now", () => {
    expect(syncedAgo('2026-10-14T15:57:30Z', now)).toBe('2\u00a0min ago');
    expect(ago(-90_000)).toBe('just now');
    expect(sentence(ago(0))).toBe('Just now');
  });
});
