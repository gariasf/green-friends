import { generateKeyPairSync } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

export const KEY = {
  issuerId: '57246542-96fe-1a63-e053-0824d011072a',
  keyId: '2X9R4HXF34',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
};

export const SIGNING_KEY = privateKey;

const API = 'https://api.appstoreconnect.apple.com';
const PAGE_SIZE = 2;

type Resource = { id: string; type: string; attributes: Record<string, unknown> };

function table(rows: string[][]): Buffer {
  return gzipSync(rows.map((row) => row.join('\t')).join('\n') + '\n');
}

const APP = ['green friends', '6823550934'];

const INSTALL_COLUMNS = [
  'Date',
  'App Name',
  'App Apple Identifier',
  'Event',
  'Download Type',
  'App Version',
  'Device',
  'Platform Version',
  'Source Type',
  'Page Type',
  'App Download Date',
  'Territory',
  'Counts',
  'Unique Devices',
];
const SESSION_COLUMNS = [
  'Date',
  'App Name',
  'App Apple Identifier',
  'App Version',
  'Device',
  'Platform Version',
  'Source Type',
  'Page Type',
  'App Download Date',
  'Territory',
  'Sessions',
  'Total Session Duration',
  'Unique Devices',
];
const CRASH_COLUMNS = [
  'Date',
  'App Name',
  'App Apple Identifier',
  'App Version',
  'Device',
  'Platform Version',
  'Crashes',
  'Unique Devices',
];
const OPT_IN_COLUMNS = [
  'Date',
  'App Name',
  'App Apple Identifier',
  'Downloading Users',
  'Users Opting-In',
];

const SEARCH = ['App Store search', 'Product page'];

export const SEGMENTS: Record<string, Buffer> = {
  'installs-1205': table([
    INSTALL_COLUMNS,
    [
      '2026-12-03',
      ...APP,
      'Install',
      'First-time download',
      '1.0.0',
      'iPhone',
      'iOS 26.1',
      ...SEARCH,
      '2026-12-03',
      'ES',
      '9',
      '9',
    ],
    [
      '2026-12-04',
      ...APP,
      'Install',
      'First-time download',
      '1.0.0',
      'iPhone',
      'iOS 26.1',
      ...SEARCH,
      '2026-12-04',
      'ES',
      '5',
      '5',
    ],
  ]),
  'installs-1206-a': table([
    INSTALL_COLUMNS,
    [
      '2026-12-04',
      ...APP,
      'Install',
      'First-time download',
      '1.0.0',
      'iPhone',
      'iOS 26.1',
      ...SEARCH,
      '2026-12-04',
      'ES',
      '7',
      '7',
    ],
    [
      '2026-12-04',
      ...APP,
      'Install',
      'Redownload',
      '1.0.0',
      'iPhone',
      'iOS 26.1',
      ...SEARCH,
      '',
      'ES',
      '2',
      '2',
    ],
  ]),
  'installs-1206-b': table([
    INSTALL_COLUMNS,
    [
      '2026-12-05',
      ...APP,
      'Delete',
      'First-time download',
      '1.0.0',
      'iPhone',
      'iOS 26.1',
      ...SEARCH,
      '2026-12-03',
      'ES',
      '3',
      '3',
    ],
  ]),
  'sessions-1206': table([
    SESSION_COLUMNS,
    [
      '2026-12-05',
      ...APP,
      '1.0.0',
      'iPhone',
      'iOS 26.1',
      ...SEARCH,
      '2026-12-03',
      'ES',
      '40',
      '3600',
      '12',
    ],
    ['2026-12-05', ...APP, '1.1.0', 'iPad', 'iOS 26.1', ...SEARCH, '', 'GB', '10', '900', '5'],
  ]),
  'crashes-1206': table([
    CRASH_COLUMNS,
    ['2026-12-05', ...APP, '1.0.0', 'iPhone', 'iOS 26.1', '2', '2'],
    ['2026-12-05', ...APP, '1.1.0', 'iPad', 'iOS 26.1', '1', '1'],
  ]),
  'opt-in-1206': table([OPT_IN_COLUMNS, ['2026-12-05', ...APP, '20', '8']]),
};

const REPORTS: Resource[] = [
  ['installs', 'App Store Installation and Deletion Detailed'],
  ['installs-standard', 'App Store Installation and Deletion Standard'],
  ['sessions-detailed', 'App Sessions Detailed'],
  ['sessions', 'App Sessions Standard'],
  ['crashes-expanded', 'App Crashes Expanded'],
  ['crashes', 'App Crashes'],
  ['opt-in', 'App Store Opt-in'],
].map(([id, name]) => ({
  id,
  type: 'analyticsReports',
  attributes: { name, category: 'APP_USAGE' },
}));

function instance(id: string, processingDate: string): Resource {
  return {
    id,
    type: 'analyticsReportInstances',
    attributes: { granularity: 'DAILY', processingDate },
  };
}

const INSTANCES: Record<string, Resource[]> = {
  'installs-standard': [
    instance('installs-1206', '2026-12-06'),
    instance('installs-1205', '2026-12-05'),
  ],
  sessions: [instance('sessions-1206', '2026-12-06')],
  crashes: [instance('crashes-1206', '2026-12-06')],
  'opt-in': [instance('opt-in-1206', '2026-12-06')],
};

const SEGMENTS_OF: Record<string, string[]> = {
  'installs-1205': ['installs-1205'],
  'installs-1206': ['installs-1206-a', 'installs-1206-b'],
  'sessions-1206': ['sessions-1206'],
  'crashes-1206': ['crashes-1206'],
  'opt-in-1206': ['opt-in-1206'],
};

function request(id: string, stoppedDueToInactivity: boolean): Resource {
  return {
    id,
    type: 'analyticsReportRequests',
    attributes: { accessType: 'ONGOING', stoppedDueToInactivity },
  };
}

export const STOPPED_AND_ACTIVE = [
  request('stopped', true),
  request('stopped-too', true),
  request('active', false),
];

export function fakeAppStore(requests: Resource[] = STOPPED_AND_ACTIVE) {
  const calls: { method: string; url: string; authorization: string | null; body?: unknown }[] = [];

  function page(all: Resource[], url: URL) {
    const cursor = Number(url.searchParams.get('cursor') ?? 0);
    const next = new URL(url);
    next.searchParams.set('cursor', String(cursor + PAGE_SIZE));
    return Response.json({
      data: all.slice(cursor, cursor + PAGE_SIZE),
      links: cursor + PAGE_SIZE < all.length ? { next: next.toString() } : {},
    });
  }

  async function fetch(address: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(address);
    const method = init.method ?? 'GET';
    calls.push({
      method,
      url: address,
      authorization: new Headers(init.headers).get('Authorization'),
      body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
    });
    if (url.origin === 'https://segments.example') {
      return new Response(SEGMENTS[url.pathname.slice(1, -'.csv.gz'.length)]);
    }
    if (`${url.origin}` !== API) return new Response('not found', { status: 404 });
    const path = url.pathname.split('/').slice(1);
    if (method === 'POST' && url.pathname === '/v1/analyticsReportRequests') {
      const created = request('created', false);
      requests.push(created);
      return Response.json({ data: created }, { status: 201 });
    }
    if (url.pathname === '/v1/apps/6823550934/analyticsReportRequests') return page(requests, url);
    if (path[1] === 'analyticsReportRequests' && path[3] === 'reports') {
      return page(path[2] === 'created' ? [] : REPORTS, url);
    }
    if (path[1] === 'analyticsReports') return page(INSTANCES[path[2]] ?? [], url);
    if (path[1] === 'analyticsReportInstances') {
      const segments = (SEGMENTS_OF[path[2]] ?? []).map((name) => ({
        id: name,
        type: 'analyticsReportSegments',
        attributes: {
          checksum: 'unchecked',
          sizeInBytes: SEGMENTS[name].length,
          url: `https://segments.example/${name}.csv.gz`,
        },
      }));
      return page(segments, url);
    }
    return new Response('not found', { status: 404 });
  }

  return { fetch, calls, requests };
}
