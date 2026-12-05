import initSqlJs, { type SqlJsStatic } from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { evaluateCare, needsAttention } from '../../src/core/care';
import { localDay } from '../../src/core/dates';
import { NewerExportError } from '../../src/core/import';
import { listPlants } from '../../src/core/plants';
import { plantsNeedYou, plural, syncedAgo } from '../../src/ui/words';
import { openGarden, type Garden } from './garden';
import { AppMark } from './icons';
import { historyEntry, keepScroll, keptScroll, route, type Route } from './route';
import { GardenPage, PlantDetail, Today, type GardenFilter } from './screens';
import { APP_PAIRING_LINK, keyFromFragment, toBase64url } from '../../src/core/sync';
import { loadSnapshot, snapshotVersion, storeKey, storedKey } from './snapshot';

type Message = {
  kind: 'message';
  title: string;
  line: string;
  steps?: readonly string[];
  retry?: true;
};

type State =
  | { kind: 'loading' }
  | Message
  | {
      kind: 'garden';
      garden: Garden;
      takenAt: Date | null;
      /** Which upload the shown Snapshot is (snapshotVersion), to tell a newer one. */
      version: string | null;
      pairKey: Uint8Array;
      /** The made-up Garden (`?sample`, dev only), which no relay follows. */
      sample?: true;
    };

const UNPAIRED = {
  kind: 'message',
  title: 'Not paired yet',
  line: 'Your Garden opens here once you open its Pairing link in this browser.',
  steps: [
    'In Green Friends on your iPhone, open Settings and turn on Sync.',
    'Tap Share Pairing link and send it to this computer.',
    'Open the link here. This browser keeps it, so next time your Garden opens straight away.',
  ],
} as const;

const NO_GARDEN = {
  kind: 'message',
  title: 'No Garden found',
  line: "Nothing has synced with this Pairing link, or Sync was reset since. Turn Sync on in Green Friends' Settings, or open the Pairing link it shows now.",
} as const;

/** sql.js, compiled once for every Snapshot the page opens; tried again after a failure. */
let sqlJs: Promise<SqlJsStatic> | undefined;

/**
 * The key from a Pairing link just opened, kept and cleared from the address bar, or the one kept
 * before. A browser that won't keep it (a private window) keeps the link as it is instead, so a
 * reload still finds the key.
 */
// ponytail: a key only in the link leaves the address bar at the first tab, so a reload there asks
// to pair again; keep it in sessionStorage if that ever matters.
async function pairingKey(): Promise<Uint8Array | undefined> {
  const fromLink = keyFromFragment(location.hash);
  if (!fromLink) return storedKey().catch(() => undefined);
  try {
    await storeKey(fromLink);
    history.replaceState(null, '', location.pathname + location.search);
  } catch {
    // Kept in the link only.
  }
  return fromLink;
}

function loadSqlJs(): Promise<SqlJsStatic> {
  sqlJs ??= initSqlJs({ locateFile: () => wasmUrl }).catch((error) => {
    sqlJs = undefined;
    throw error;
  });
  return sqlJs;
}

/** The latest Snapshot under `key`, opened; throws as loadSnapshot and openGarden do. */
async function open(key: Uint8Array): Promise<State> {
  const [snapshot, SQL] = await Promise.all([loadSnapshot(key), loadSqlJs()]);
  if (!snapshot) return NO_GARDEN;
  return {
    kind: 'garden',
    garden: openGarden(SQL, snapshot.zip),
    takenAt: snapshot.takenAt,
    version: snapshot.version,
    pairKey: key,
  };
}

/** What the page says of a Snapshot it can't open. */
function cantOpen(error: unknown): Message {
  if (error instanceof NewerExportError) {
    return {
      kind: 'message',
      title: 'Update needed',
      line: 'Your phone has a newer Green Friends. This page needs an update.',
    };
  }
  const reason = error instanceof Error ? error.message : String(error);
  return { kind: 'message', title: 'Could not open your Garden', line: reason, retry: true };
}

async function load(): Promise<State> {
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('sample')) {
    const { loadSamplePhotos, openSampleGarden } = await import('./sample');
    return {
      kind: 'garden',
      garden: openSampleGarden(await loadSqlJs(), await loadSamplePhotos()),
      takenAt: new Date(),
      version: null,
      pairKey: new Uint8Array(32),
      sample: true,
    };
  }
  const key = await pairingKey();
  if (!key) return UNPAIRED;
  return open(key).catch(cantOpen);
}

/** How often an open page asks the relay whether a newer Snapshot came (spec #99). */
const CHECK_MS = 30_000;

/**
 * Keeps the shown Garden the latest Snapshot's (spec #99): when the tab comes back into view or
 * the browser back online, and every CHECK_MS while it shows, it asks the relay which upload the
 * latest Snapshot is (a HEAD, so nothing downloads) and opens a newer one in place of the shown. Each
 * check moves `now` on, for Synced's "2 min ago" and Today's day; `failed` holds until one passes.
 */
function useFollow(state: State, setState: (state: State) => void) {
  const [now, setNow] = useState(() => new Date());
  const [failed, setFailed] = useState(false);
  const shown = state.kind === 'garden' ? state : null;
  useEffect(() => {
    if (!shown || shown.sample) return;
    let busy = false;
    let left = false;
    const check = async () => {
      if (busy || document.hidden) return;
      busy = true;
      setNow(new Date());
      try {
        const latest = await snapshotVersion(shown.pairKey);
        const next = latest === shown.version ? null : await open(shown.pairKey);
        if (left) {
          if (next?.kind === 'garden') next.garden.close();
          return;
        }
        if (next) setState(next);
        setFailed(false);
      } catch (error) {
        // A newer Snapshot that won't open says why, as at load; a relay out of reach keeps the
        // Garden shown, noted beside Synced.
        if (left) return;
        if (error instanceof NewerExportError) setState(cantOpen(error));
        else setFailed(true);
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', check);
    addEventListener('online', check);
    return () => {
      left = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      removeEventListener('online', check);
    };
  }, [shown, setState]);
  return { now, failed };
}

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [loads, setLoads] = useState(0);
  const [screen, setScreen] = useState(() => route(location.hash));
  const reload = useCallback(() => {
    setState({ kind: 'loading' });
    setLoads((count) => count + 1);
  }, []);
  useEffect(() => {
    let stale = false;
    void load().then((next) => {
      if (!stale) setState(next);
      else if (next.kind === 'garden') next.garden.close();
    });
    return () => {
      stale = true;
    };
  }, [loads]);
  useEffect(() => {
    const onHashChange = () => {
      // A Pairing link pasted into this tab changes only the fragment, which reloads nothing.
      if (keyFromFragment(location.hash)) reload();
      setScreen(route(location.hash));
    };
    addEventListener('hashchange', onHashChange);
    return () => removeEventListener('hashchange', onHashChange);
  }, [reload]);

  const { now, failed } = useFollow(state, setState);
  // A Garden a newer Snapshot replaced is closed once the new one shows. A ref rather than an
  // effect's cleanup, which StrictMode runs on a Garden still shown.
  const shownGarden = useRef<Garden | null>(null);
  useEffect(() => {
    const garden = state.kind === 'garden' ? state.garden : null;
    if (shownGarden.current && shownGarden.current !== garden) shownGarden.current.close();
    shownGarden.current = garden;
    if (!garden) document.title = 'Green Friends';
  }, [state]);

  if (state.kind === 'loading') {
    return (
      <main className="loading" aria-busy="true">
        <p role="status">Opening your Garden…</p>
      </main>
    );
  }
  if (state.kind === 'message') return <MessagePage message={state} onRetry={reload} />;
  return (
    <GardenBoundary>
      <GardenView
        garden={state.garden}
        takenAt={state.takenAt}
        pairKey={state.pairKey}
        screen={screen}
        now={now}
        failed={failed}
      />
    </GardenBoundary>
  );
}

function MessagePage({ message, onRetry }: { message: Message; onRetry: () => void }) {
  return (
    <div className="message-page">
      <a className="message-brand" href="/">
        <AppMark />
        Green Friends
      </a>
      <main className="message">
        <h1>{message.title}</h1>
        <p>{message.line}</p>
        {message.steps && (
          <ol className="pair-steps">
            {message.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}
        {message.retry && (
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        )}
      </main>
    </div>
  );
}

class GardenBoundary extends Component<{ children: ReactNode }, { failure: Message | null }> {
  state: { failure: Message | null } = { failure: null };

  static getDerivedStateFromError(error: unknown) {
    return { failure: cantOpen(error) };
  }

  render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    return <MessagePage message={failure} onRetry={() => location.reload()} />;
  }
}

const SYNCED = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * The Garden's screens in the shell (spec #41): a sidebar with the app's mark and name, Today and
 * Garden with their counts, and how long ago the Snapshot was taken at its foot, as of `now`
 * (spec #99); below 60rem, a top bar. Beside it one page (spec #72): Today, the Garden, or a plant
 * at its own address.
 */
function GardenView({
  garden,
  takenAt,
  pairKey,
  screen,
  now,
  failed,
}: {
  garden: Garden;
  takenAt: Date | null;
  pairKey: Uint8Array;
  screen: Route;
  now: Date;
  failed: boolean;
}) {
  const { photoUrl } = garden;
  const today = localDay(new Date());
  const { needYou, plants } = useMemo(
    () => ({
      needYou: evaluateCare(garden.db, today).filter(needsAttention).length,
      plants: listPlants(garden.db).length,
    }),
    [garden, today],
  );
  const [filter, setFilter] = useState<GardenFilter>({ show: 'all', query: '' });
  const entry = useRef('');
  useEffect(() => {
    const onScroll = () => keepScroll(entry.current);
    addEventListener('scroll', onScroll, { passive: true });
    return () => removeEventListener('scroll', onScroll);
  }, []);
  // A layout effect: the entry changes before the new screen's first scroll event is kept.
  useLayoutEffect(() => {
    entry.current = historyEntry();
    const heading = document.querySelector<HTMLElement>('main h1');
    heading?.focus({ preventScroll: true });
    document.title = [heading?.textContent, 'Green Friends'].filter(Boolean).join(' · ');
    const kept = keptScroll(entry.current);
    const guide = screen.tab === 'plant' && screen.view.page === 'guide';
    const section = guide ? document.getElementById('care-guide') : null;
    if (section && kept === undefined) section.scrollIntoView();
    else scrollTo(0, kept ?? 0);
  }, [screen]);

  // Two copies, one shown: the sidebar's foot, or below 60rem the page's (app.css).
  const synced = (place: 'in-sidebar' | 'at-foot') =>
    takenAt && (
      <p className={`synced ${place}`}>
        Synced{' '}
        <time dateTime={takenAt.toISOString()} title={SYNCED.format(takenAt)}>
          {syncedAgo(takenAt, now)}
        </time>
        {failed && " · couldn't check for changes"}
      </p>
    );
  return (
    <div className="shell">
      <header className="sidebar">
        <p className="brand">
          <AppMark />
          <span>Green Friends</span>
        </p>
        <nav aria-label="Screens">
          <a
            href="#/"
            aria-current={screen.tab === 'today' ? 'page' : undefined}
            aria-label={needYou > 0 ? `Today, ${plantsNeedYou(needYou)}` : undefined}
          >
            Today
            {needYou > 0 && <span className="count">{needYou}</span>}
          </a>
          <a
            href="#/garden"
            aria-current={
              screen.tab === 'garden' ? 'page' : screen.tab === 'plant' ? 'true' : undefined
            }
            aria-label={`Garden, ${plural(plants, 'plant')}`}
          >
            Garden
            <span className="count quiet">{plants}</span>
          </a>
        </nav>
        {/* The Pairing link as the app takes it, for a phone to pair and restore from (#40). */}
        <a className="open-app" href={`${APP_PAIRING_LINK}#k=${toBase64url(pairKey)}`}>
          Open in Green Friends
        </a>
        {synced('in-sidebar')}
      </header>
      <main className="page">
        {screen.tab === 'today' && <Today garden={garden} photoUrl={photoUrl} today={today} />}
        {screen.tab === 'garden' && (
          <GardenPage
            garden={garden}
            photoUrl={photoUrl}
            today={today}
            filter={filter}
            onFilter={setFilter}
          />
        )}
        {screen.tab === 'plant' && (
          <PlantDetail
            garden={garden}
            id={screen.id}
            view={screen.view}
            photoUrl={photoUrl}
            today={today}
          />
        )}
      </main>
      {synced('at-foot')}
    </div>
  );
}
