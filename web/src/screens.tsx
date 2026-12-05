import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';

import {
  dueCare,
  effectiveSchedule,
  evaluateCare,
  needsAttention,
  nextCare,
  plantSeasonOn,
  type SeasonOn,
} from '../../src/core/care';
import { readCareGuide } from '../../src/core/careGuide';
import { listCareEvents, type CareEvent } from '../../src/core/careLog';
import { localNoon, shiftDays } from '../../src/core/dates';
import {
  CARE_TYPES,
  getPlant,
  listPlants,
  SEASONAL,
  type CareSchedule,
  type CareType,
} from '../../src/core/plants';
import { getSettings } from '../../src/core/settings';
import { getSpecies } from '../../src/core/species';
import {
  agoLine,
  CARE_WORDS,
  COMING_UP,
  dateLabel,
  dueLine,
  entries,
  everyLine,
  lastLine,
  nextCareLine,
  NEEDS_YOU,
  NO_SCHEDULE_LINE,
  PAUSED,
  noPlantCalled,
  plantsInCare,
  plantsNeedYou,
  plural,
  scientificBeneath,
  SEARCH_PLANTS,
  seasonLine,
  sentence,
  SOMETHING_WRONG,
  tileValue,
  whoseSchedule,
} from '../../src/ui/words';
import type { Garden } from './garden';
import { guides } from '../../src/ui/guides';
import { Calendar } from './calendar';
import { Breadcrumbs, Section, Toggle } from './frame';
import { GuideSection, seasonMonths, SymptomsView, SymptomView, type PlantView } from './guide';
import { CareIcon, GuideIcon, objectPosition, Thumb } from './icons';
import { planDays } from './plan';

export type PhotoUrl = (filename: string | null) => string | undefined;

export function Today({
  garden,
  photoUrl,
  today,
}: {
  garden: Garden;
  photoUrl: PhotoUrl;
  today: string;
}) {
  const inCare = useMemo(() => evaluateCare(garden.db, today), [garden, today]);
  const plants = inCare.filter(needsAttention);
  const monday = shiftDays(today, -((localNoon(today).getDay() + 6) % 7));
  const plan = useMemo(() => planDays(garden.db, today, monday, 14), [garden, today, monday]);
  const date = localNoon(today).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const range = `${dateLabel(plan[0].day, today)} – ${dateLabel(plan[13].day, today)}`;

  return (
    <>
      <header className="page-head">
        <h1 tabIndex={-1}>Today</h1>
        <p className="date">{date}</p>
      </header>
      {inCare.length === 0 && (
        <Empty title="No plants in care" line="Add one in Green Friends on your phone." />
      )}
      {inCare.length > 0 && plants.length === 0 && <Empty title="All caught up" />}
      {plants.length > 0 && (
        <Section title={plantsNeedYou(plants.length)}>
          <ul className="cards">
            {plants.map((plant) => (
              <li key={plant.id}>
                <a className="card" href={`#/plant/${plant.id}`}>
                  <Thumb
                    src={photoUrl(plant.photo)}
                    focus={plant.focus}
                    name={plant.displayName}
                    size="lg"
                  />
                  <span className="card-body">
                    <span className="name">{plant.displayName}</span>
                    <ul className="due">
                      {dueCare(plant).map(({ type, daysOverdue }) => (
                        <li key={type}>
                          <CareIcon type={type} size={16} />
                          <span className="due-words">
                            <span>{CARE_WORDS[type].label}</span>
                            {daysOverdue > 0 ? (
                              <span className="overdue">{plural(daysOverdue, 'day')} overdue</span>
                            ) : (
                              <span className="due-today">Due today</span>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {inCare.length > 0 && (
        <Section title={COMING_UP} note={range}>
          <Calendar plan={plan} today={today} photoUrl={photoUrl} />
        </Section>
      )}
    </>
  );
}

export type GardenFilter = { show: 'all' | 'needYou'; query: string };

const SIZES = { S: '9rem', M: '13rem', L: '18rem' } as const;
type Size = keyof typeof SIZES;
const SIZE_KEY = 'garden-photo-size';

function storedSize(): Size {
  try {
    const kept = localStorage.getItem(SIZE_KEY);
    return kept && kept in SIZES ? (kept as Size) : 'M';
  } catch {
    return 'M';
  }
}

export function GardenPage({
  garden,
  photoUrl,
  today,
  filter,
  onFilter,
}: {
  garden: Garden;
  photoUrl: PhotoUrl;
  today: string;
  filter: GardenFilter;
  onFilter: (filter: GardenFilter) => void;
}) {
  const plants = useMemo(() => {
    const care = new Map(evaluateCare(garden.db, today).map((plant) => [plant.id, plant]));
    return listPlants(garden.db).flatMap((plant) => care.get(plant.id) ?? []);
  }, [garden, today]);
  const { show, query } = filter;
  const [size, setSize] = useState<Size>(storedSize);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = (event.target as HTMLElement).closest('input, textarea, [contenteditable]');
      if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        search.current?.focus();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const choose = (next: Size) => {
    setSize(next);
    try {
      localStorage.setItem(SIZE_KEY, next);
    } catch {
      // Kept for this visit only.
    }
  };
  const needYou = plants.filter(needsAttention);
  const needle = query.trim().toLowerCase();
  const shown = (show === 'needYou' ? needYou : plants).filter(
    (plant) =>
      !needle ||
      `${plant.displayName} ${plant.scientificName ?? ''}`.toLowerCase().includes(needle),
  );

  return (
    <>
      <header className="page-head garden-head">
        <div>
          <h1 tabIndex={-1}>Garden</h1>
          <p className="quiet">{plantsInCare(plants.length)}</p>
        </div>
        {plants.length > 0 && (
          <div className="tools">
            <Toggle
              label="Show"
              options={[
                ['all', 'All'],
                ['needYou', `${NEEDS_YOU} · ${needYou.length}`],
              ]}
              value={show}
              onChange={(next) => onFilter({ ...filter, show: next })}
            />
            <label className="search">
              <MagnifyingGlassIcon size={16} aria-hidden="true" />
              <input
                ref={search}
                type="search"
                placeholder={SEARCH_PLANTS}
                aria-label={SEARCH_PLANTS}
                aria-keyshortcuts="/"
                value={query}
                onChange={(event) => onFilter({ ...filter, query: event.target.value })}
                onKeyDown={(event) => event.key === 'Escape' && event.currentTarget.blur()}
              />
              <kbd aria-hidden="true">/</kbd>
            </label>
            <Toggle
              label="Photo size"
              options={(Object.keys(SIZES) as Size[]).map((key) => [key, key])}
              value={size}
              onChange={choose}
            />
          </div>
        )}
      </header>
      {plants.length === 0 && (
        <Empty title="No plants yet" line="Add one in Green Friends on your phone." />
      )}
      {plants.length > 0 && shown.length === 0 && (
        <p className="quiet">{needle ? noPlantCalled(query) : 'Nothing needs you today.'}</p>
      )}
      <ul className={`garden-grid size-${size}`} style={{ '--cell': SIZES[size] } as CSSProperties}>
        {shown.map((plant) => {
          const due = dueCare(plant);
          const tone = due.some((care) => care.daysOverdue > 0) ? 'overdue' : 'due-today';
          return (
            <li key={plant.id}>
              <a href={`#/plant/${plant.id}`}>
                <Thumb
                  src={photoUrl(plant.photo)}
                  focus={plant.focus}
                  name={plant.displayName}
                  size="cell"
                />
                <span className="name">{plant.displayName}</span>
                <span className="quiet line">
                  {due.length > 0 && <span className={`dot ${tone}`} />}
                  {due.length > 0 ? dueLine(due) : nextCareLine(nextCare(plant, today))}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function PlantDetail({
  garden,
  id,
  view,
  photoUrl,
  today,
}: {
  garden: Garden;
  id: string;
  view: PlantView;
  photoUrl: PhotoUrl;
  today: string;
}) {
  const plant = useMemo(() => {
    const care = evaluateCare(garden.db, today).find((candidate) => candidate.id === id);
    if (!care) return undefined;
    const row = getPlant(garden.db, id);
    const species = row.speciesId ? getSpecies(garden.db, row.speciesId) : null;
    return {
      ...care,
      row,
      events: listCareEvents(garden.db, id),
      guide: readCareGuide(garden.db, id, today, guides),
      season: plantSeasonOn(garden.db, row.speciesId, today),
      schedule: effectiveSchedule(row, species),
      months: seasonMonths(getSettings(garden.db), species?.restsInSummer ?? false),
    };
  }, [garden, id, today]);

  if (!plant) {
    return (
      <>
        <Breadcrumbs trail={[['Garden', '#/garden']]} />
        <h1 tabIndex={-1}>Not in your Garden</h1>
        <p>This plant isn&apos;t in the Garden your phone last synced.</p>
      </>
    );
  }

  const { row, events, guide } = plant;
  const name = plant.displayName;
  if (view.page === 'symptoms') return <SymptomsView id={id} name={name} />;
  if (view.page === 'symptom') {
    return (
      <SymptomView
        garden={garden}
        id={id}
        name={name}
        symptomId={view.symptomId}
        profile={guide?.profile ?? null}
        today={today}
      />
    );
  }

  const photo = photoUrl(plant.photo);
  const pot = potLine(row.potSizeCm, row.soil);
  return (
    <>
      <Breadcrumbs trail={[['Garden', '#/garden'], [name]]} />
      <header className="page-head plant-head">
        <h1 tabIndex={-1}>{name}</h1>
        <Scientific name={name} scientificName={plant.scientificName} />
        {plant.toxicToPets !== null && (
          <span className={plant.toxicToPets ? 'badge toxic' : 'badge'}>
            {plant.toxicToPets ? 'Toxic to pets' : 'Non-toxic to pets'}
          </span>
        )}
      </header>
      <div className="plant-columns">
        <section className="care-card" aria-labelledby="care-heading">
          <header className="care-card-head">
            <h2 id="care-heading">Care</h2>
            <span className="quiet">{seasonLine(plant.season, today)}</span>
          </header>
          <ul className="care-rows">
            {CARE_TYPES.map((type) => {
              const status = plant.care[type];
              const [, spoken] = tileValue(status, today);
              const lastDone = events.find((event) => event.type === type)?.occurredOn;
              const tone =
                status.state === 'due' ? (status.daysOverdue > 0 ? 'overdue' : 'due-today') : '';
              return (
                <li key={type}>
                  <CareIcon type={type} size={20} />
                  <span className="grow">
                    <strong>{CARE_WORDS[type].label}</strong>
                    <span className="quiet">
                      {intervalLine(type, plant.schedule, plant.season.season)}
                    </span>
                  </span>
                  <span className="status">
                    <span className={tone}>{sentence(spoken)}</span>
                    <span className="quiet">{lastLine(lastDone, today)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <dl className="facts">
            <div>
              <dt>Schedule</dt>
              <dd>{whoseSchedule(row)}</dd>
            </div>
            {pot && (
              <div>
                <dt>Pot</dt>
                <dd>{pot}</dd>
              </div>
            )}
          </dl>
          <a className="wrong" href={`#/plant/${id}/symptoms`}>
            <GuideIcon name="symptom" />
            <span className="grow">
              <strong>Something wrong?</strong>
              <span className="quiet">{SOMETHING_WRONG}</span>
            </span>
            <GuideIcon name="next" size={14} />
          </a>
        </section>

        <div className="plant-rail">
          {photo ? (
            // The frames app.css gives .plant-photo: 4:5 in the rail, 16:9 as a band.
            <img
              className="plant-photo"
              src={photo}
              alt={`Photo of ${name}`}
              style={
                {
                  '--frame-rail': objectPosition(plant.focus, 4 / 5),
                  '--frame-band': objectPosition(plant.focus, 16 / 9),
                } as CSSProperties
              }
            />
          ) : (
            <div className="plant-photo initial" aria-hidden="true">
              {name.trim().charAt(0).toUpperCase()}
            </div>
          )}
        </div>

        <GuideSection guide={guide} months={plant.months} />
        <Section title="Care Log" note={entries(events.length)}>
          {events.length === 0 ? (
            <p className="quiet">Nothing logged yet.</p>
          ) : (
            <table className="log">
              <tbody>
                {events.map((event) => (
                  <CareLogRow key={event.id} event={event} today={today} />
                ))}
              </tbody>
            </table>
          )}
        </Section>
      </div>
    </>
  );
}

function intervalLine(type: CareType, schedule: CareSchedule, season: SeasonOn['season']): string {
  if (type === 'repot') {
    const months = schedule.repottingMonths;
    return months === null ? NO_SCHEDULE_LINE : everyLine(months, 'month');
  }
  const { growing, dormant } = SEASONAL[type];
  if (schedule[growing] === null) return NO_SCHEDULE_LINE;
  const days = schedule[season === 'dormant' ? dormant : growing];
  return days === null ? PAUSED : everyLine(days, 'day');
}

function CareLogRow({ event, today }: { event: CareEvent; today: string }) {
  const detail = [potLine(event.potSizeCm, event.soil), event.note].filter(Boolean).join(' · ');
  return (
    <tr>
      <td className="quiet day">
        <time dateTime={event.occurredOn}>{dateLabel(event.occurredOn, today, 'short')}</time>
      </td>
      <td className="what">
        <CareIcon type={event.type} size={16} />
        {CARE_WORDS[event.type].done}
      </td>
      <td className="quiet">{detail}</td>
      <td className="quiet ago">{sentence(agoLine(event.occurredOn, today))}</td>
    </tr>
  );
}

function Scientific({ name, scientificName }: { name: string; scientificName: string | null }) {
  const scientific = scientificBeneath(name, scientificName);
  return scientific && <span className="scientific">{scientific}</span>;
}

function Empty({ title, line }: { title: string; line?: string }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {line && <p className="quiet">{line}</p>}
    </div>
  );
}

function potLine(sizeCm: number | null, soil: string | null): string {
  return [sizeCm !== null && `${sizeCm} cm pot`, soil].filter(Boolean).join(' · ');
}
