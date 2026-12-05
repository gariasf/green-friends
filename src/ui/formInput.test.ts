import { NO_SCHEDULE } from '../core/plants';
import {
  intervals,
  optionalNumber,
  potSizeProblem,
  scheduleProblem,
  startingSchedule,
  wholeNumber,
  type ScheduleForm,
} from './formInput';

describe('a number as a form takes it', () => {
  test('blank is not given, and a comma is a decimal point', () => {
    expect(optionalNumber('  ')).toBeNull();
    expect(optionalNumber(' 14,5 ')).toBe(14.5);
    expect(optionalNumber('twelve')).toBeNaN();
  });

  test('an interval is a whole number, 1 or more', () => {
    expect(['1', ' 30 ', '007'].filter(wholeNumber)).toEqual(['1', ' 30 ', '007']);
    expect(['', '0', '1.5', '1,5', '-3', '7 days'].filter(wholeNumber)).toEqual([]);
  });

  test('a pot size is blank or a positive number of cm', () => {
    expect(['', ' ', '14', '14,5', '0.5'].map(potSizeProblem)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    for (const typed of ['0', '-2', 'big', '1.2.3']) {
      expect(potSizeProblem(typed)).toBe('Pot size: enter a number of cm, like 14.');
    }
  });
});

describe("a plant's own schedule as typed", () => {
  const DEFAULT = { own: false, growing: '', dormant: '' };
  const form = (typed: Partial<ScheduleForm>): ScheduleForm => ({
    water: DEFAULT,
    fertilize: DEFAULT,
    repot: DEFAULT,
    ...typed,
  });

  test('starts from the Overrides the plant has, blank elsewhere', () => {
    const plant = { ...NO_SCHEDULE, wateringGrowingDays: 7, repottingMonths: 18 };

    expect(startingSchedule(plant)).toEqual({
      water: { own: true, growing: '7', dormant: '' },
      fertilize: DEFAULT,
      repot: { own: true, growing: '18', dormant: '' },
    });
  });

  test('a care type switched on takes the intervals it shadows', () => {
    const species = {
      ...NO_SCHEDULE,
      fertilizingGrowingDays: 30,
      fertilizingDormantDays: 60,
      repottingMonths: 24,
    };

    expect(intervals('fertilize', species)).toEqual({ growing: '30', dormant: '60' });
    expect(intervals('repot', species)).toEqual({ growing: '24', dormant: '' });
    expect(intervals('water', null)).toEqual({ growing: '', dormant: '' });
  });

  test('has nothing to fix while every care type follows its default', () => {
    expect(scheduleProblem(form({}), 'Species schedule')).toBeNull();
  });

  test('needs a Growing interval, or the default picked again', () => {
    const typed = form({ water: { own: true, growing: ' ', dormant: '14' } });

    expect(scheduleProblem(typed, 'Species schedule')).toBe(
      'Water: enter how often, or pick Species schedule.',
    );
    expect(scheduleProblem(typed, 'None')).toBe('Water: enter how often, or pick None.');
  });

  test('takes whole days, or whole months for repotting', () => {
    expect(
      scheduleProblem(form({ fertilize: { own: true, growing: '1.5', dormant: '' } }), 'None'),
    ).toBe('Fertilize: enter whole days, 1 or more.');
    expect(scheduleProblem(form({ repot: { own: true, growing: '0', dormant: '' } }), 'None')).toBe(
      'Repot: enter whole months, 1 or more.',
    );
  });

  test('takes a blank Dormant interval as Paused, anything else as whole days', () => {
    expect(
      scheduleProblem(form({ water: { own: true, growing: '7', dormant: '' } }), 'None'),
    ).toBeNull();
    expect(
      scheduleProblem(form({ water: { own: true, growing: '7', dormant: 'never' } }), 'None'),
    ).toBe('Water: enter whole days for the Dormant season, or leave it blank.');
  });

  test('names the first care type that needs fixing', () => {
    const typed = form({
      water: { own: true, growing: '7', dormant: '' },
      fertilize: { own: true, growing: '', dormant: '' },
      repot: { own: true, growing: 'x', dormant: '' },
    });

    expect(scheduleProblem(typed, 'None')).toBe('Fertilize: enter how often, or pick None.');
  });
});
