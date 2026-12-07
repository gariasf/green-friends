import { createPublicKey, verify } from 'node:crypto';

import { PGlite } from '@electric-sql/pglite';
import { beforeEach, expect, test, vi } from 'vitest';

import { appStoreKey, appStoreToken, parseTable, pullAppleReports } from '../src/apple.ts';
import { archive } from '../src/archive.ts';
import { fakeAppStore, KEY, SIGNING_KEY } from './app-store-fixture.ts';

function decode(part: string) {
  return JSON.parse(Buffer.from(part, 'base64url').toString());
}

test('the token is an ES256 JWT for App Store Connect, valid 15 minutes, signed with the key', () => {
  const token = appStoreToken(KEY, new Date('2026-12-07T09:00:00Z'));
  const [header, payload, signature] = token.split('.');

  expect(decode(header)).toEqual({ alg: 'ES256', kid: '2X9R4HXF34', typ: 'JWT' });
  expect(decode(payload)).toEqual({
    iss: '57246542-96fe-1a63-e053-0824d011072a',
    iat: 1796634000,
    exp: 1796634900,
    aud: 'appstoreconnect-v1',
  });
  expect(
    verify(
      'sha256',
      Buffer.from(`${header}.${payload}`),
      { key: createPublicKey(SIGNING_KEY), dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  ).toBe(true);
});

test.each([
  ['with its line breaks', (pem: string) => pem],
  ['on one line with literal \\n', (pem: string) => pem.trim().replaceAll('\n', '\\n')],
  [
    'with spaces for line breaks, as a one-line field pastes it',
    (pem: string) => pem.trim().replaceAll('\n', ' '),
  ],
  ['with its line breaks dropped', (pem: string) => pem.trim().replaceAll('\n', '')],
])('the key from the stack signs, its PEM pasted %s', (_form, paste) => {
  const key = appStoreKey({
    APP_STORE_CONNECT_ISSUER_ID: KEY.issuerId,
    APP_STORE_CONNECT_KEY_ID: KEY.keyId,
    APP_STORE_CONNECT_PRIVATE_KEY: paste(KEY.privateKey),
  });
  const [header, payload, signature] = appStoreToken(key!, new Date()).split('.');
  expect(
    verify(
      'sha256',
      Buffer.from(`${header}.${payload}`),
      { key: createPublicKey(SIGNING_KEY), dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  ).toBe(true);
});

test('without the three variables, Apple is skipped', () => {
  expect(appStoreKey({})).toBeNull();
  expect(
    appStoreKey({
      APP_STORE_CONNECT_ISSUER_ID: KEY.issuerId,
      APP_STORE_CONNECT_KEY_ID: KEY.keyId,
      APP_STORE_CONNECT_PRIVATE_KEY: '',
    }),
  ).toBeNull();
});

let database: PGlite;

beforeEach(async () => {
  database = new PGlite();
  const noRows = { sql: async () => [], sourceMap: async () => null };
  await archive({ database, cloudflare: noRows, now: new Date('2026-12-07T00:00:00Z') });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

async function appleRows() {
  const { rows } = await database.query<Record<string, unknown>>(
    'SELECT instance_id, report, day::text, columns FROM apple_rows ORDER BY report, day, instance_id, segment, place',
  );
  return rows;
}

test('an active ONGOING request is reused, found past the first page', async () => {
  const appStore = fakeAppStore();

  await pullAppleReports({ database, fetch: appStore.fetch, key: KEY });

  expect(appStore.calls.filter((call) => call.method === 'POST')).toEqual([]);
  const listed = appStore.calls.filter((call) => call.url.includes('analyticsReportRequests'));
  expect(listed.map((call) => call.url)).toEqual([
    'https://api.appstoreconnect.apple.com/v1/apps/6823550934/analyticsReportRequests?filter[accessType]=ONGOING',
    'https://api.appstoreconnect.apple.com/v1/apps/6823550934/analyticsReportRequests?filter%5BaccessType%5D=ONGOING&cursor=2',
    'https://api.appstoreconnect.apple.com/v1/analyticsReportRequests/active/reports?filter[category]=APP_USAGE&limit=200',
    'https://api.appstoreconnect.apple.com/v1/analyticsReportRequests/active/reports?filter%5Bcategory%5D=APP_USAGE&limit=200&cursor=2',
    'https://api.appstoreconnect.apple.com/v1/analyticsReportRequests/active/reports?filter%5Bcategory%5D=APP_USAGE&limit=200&cursor=4',
    'https://api.appstoreconnect.apple.com/v1/analyticsReportRequests/active/reports?filter%5Bcategory%5D=APP_USAGE&limit=200&cursor=6',
  ]);
});

test('without an active request, one is made for the app, and nothing comes until Apple has reports', async () => {
  const appStore = fakeAppStore([]);

  await pullAppleReports({ database, fetch: appStore.fetch, key: KEY });
  await pullAppleReports({ database, fetch: appStore.fetch, key: KEY });

  expect(appStore.calls.filter((call) => call.method === 'POST')).toEqual([
    {
      method: 'POST',
      url: 'https://api.appstoreconnect.apple.com/v1/analyticsReportRequests',
      authorization: expect.stringMatching(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/),
      body: {
        data: {
          type: 'analyticsReportRequests',
          attributes: { accessType: 'ONGOING' },
          relationships: { app: { data: { type: 'apps', id: '6823550934' } } },
        },
      },
    },
  ]);
  expect(await appleRows()).toEqual([]);
});

test('every API call carries a token, and segment downloads none', async () => {
  const appStore = fakeAppStore();

  await pullAppleReports({ database, fetch: appStore.fetch, key: KEY });

  for (const call of appStore.calls) {
    if (call.url.startsWith('https://segments.example/')) expect(call.authorization).toBeNull();
    else expect(call.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  }
});

test("the Standard reports' gzipped tables become rows, a newer instance replacing a day it repeats", async () => {
  const appStore = fakeAppStore();

  await pullAppleReports({ database, fetch: appStore.fetch, key: KEY });

  const rows = await appleRows();
  expect(rows.map(({ instance_id, report, day }) => `${report} ${day} ${instance_id}`)).toEqual([
    'crashes 2026-12-05 crashes-1206',
    'crashes 2026-12-05 crashes-1206',
    'installs_and_deletions 2026-12-03 installs-1205',
    'installs_and_deletions 2026-12-04 installs-1206',
    'installs_and_deletions 2026-12-04 installs-1206',
    'installs_and_deletions 2026-12-05 installs-1206',
    'opt_in 2026-12-05 opt-in-1206',
    'sessions 2026-12-05 sessions-1206',
    'sessions 2026-12-05 sessions-1206',
  ]);
  expect(rows.find((row) => row.report === 'opt_in')?.columns).toEqual({
    Date: '2026-12-05',
    'App Name': 'green friends',
    'App Apple Identifier': '6823550934',
    'Downloading Users': '20',
    'Users Opting-In': '8',
  });
  expect(rows.find((row) => row.report === 'crashes')?.columns).toEqual({
    Date: '2026-12-05',
    'App Name': 'green friends',
    'App Apple Identifier': '6823550934',
    'App Version': '1.0.0',
    Device: 'iPhone',
    'Platform Version': 'iOS 26.1',
    Crashes: '2',
    'Unique Devices': '2',
  });
});

test('a pull run again downloads nothing new and doubles nothing', async () => {
  const appStore = fakeAppStore();
  await pullAppleReports({ database, fetch: appStore.fetch, key: KEY });
  const before = await appleRows();
  const downloads = () =>
    appStore.calls.filter((call) => call.url.startsWith('https://segments.example/')).length;
  const firstDownloads = downloads();

  await pullAppleReports({ database, fetch: appStore.fetch, key: KEY });

  expect(downloads()).toBe(firstDownloads);
  expect(await appleRows()).toEqual(before);
});

test('an instance whose rows went in but that was never marked pulled adds nothing twice', async () => {
  const appStore = fakeAppStore();
  await pullAppleReports({ database, fetch: appStore.fetch, key: KEY });
  const before = await appleRows();
  await database.query('DELETE FROM apple_instances');

  await pullAppleReports({ database, fetch: appStore.fetch, key: KEY });

  expect(await appleRows()).toEqual(before);
});

test('a table may come comma-separated, with quoted values', () => {
  expect(parseTable('Date,App Name,Counts\r\n2026-12-05,"green, ""friends""",3\r\n')).toEqual([
    { Date: '2026-12-05', 'App Name': 'green, "friends"', Counts: '3' },
  ]);
});
