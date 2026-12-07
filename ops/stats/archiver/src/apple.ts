import { createPrivateKey, sign } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

import type { Database } from './archive.ts';

export type AppStoreKey = { issuerId: string; keyId: string; privateKey: string };

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

type Resource = { id: string; attributes: Record<string, unknown> };

const API = 'https://api.appstoreconnect.apple.com';
const APP_ID = '6823550934';
const TOKEN_LIFETIME_SECONDS = 15 * 60;

export const REPORTS: Record<string, RegExp> = {
  installs_and_deletions: /^App Store Installations? and Deletions?( Standard)?$/i,
  sessions: /^App Sessions( Standard)?$/i,
  crashes: /^App Crashes( Standard)?$/i,
  opt_in: /^App (Store )?Opt[- ]?In( Standard)?$/i,
};

export function appStoreKey(environment: Record<string, string | undefined>): AppStoreKey | null {
  const issuerId = environment.APP_STORE_CONNECT_ISSUER_ID;
  const keyId = environment.APP_STORE_CONNECT_KEY_ID;
  const privateKey = environment.APP_STORE_CONNECT_PRIVATE_KEY;
  if (!issuerId || !keyId || !privateKey) return null;
  const body = privateKey.replace(/-----(BEGIN|END) PRIVATE KEY-----|\\n|\s/g, '');
  const lines = body.match(/.{1,64}/g) ?? [];
  return {
    issuerId,
    keyId,
    privateKey: ['-----BEGIN PRIVATE KEY-----', ...lines, '-----END PRIVATE KEY-----', ''].join(
      '\n',
    ),
  };
}

export function appStoreToken(key: AppStoreKey, now: Date): string {
  const issuedAt = Math.floor(now.getTime() / 1000);
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
  const unsigned = [
    encode({ alg: 'ES256', kid: key.keyId, typ: 'JWT' }),
    encode({
      iss: key.issuerId,
      iat: issuedAt,
      exp: issuedAt + TOKEN_LIFETIME_SECONDS,
      aud: 'appstoreconnect-v1',
    }),
  ].join('.');
  const signature = sign('sha256', Buffer.from(unsigned), {
    key: createPrivateKey(key.privateKey),
    dsaEncoding: 'ieee-p1363',
  });
  return `${unsigned}.${signature.toString('base64url')}`;
}

export async function pullAppleReports({
  database,
  fetch,
  key,
}: {
  database: Database;
  fetch: Fetch;
  key: AppStoreKey;
}): Promise<void> {
  async function call(url: string, init: RequestInit = {}) {
    const response = await fetch(url.startsWith('http') ? url : `${API}${url}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${appStoreToken(key, new Date())}`,
        'Content-Type': 'application/json',
      },
    });
    if (!response.ok) {
      throw new Error(`App Store Connect ${response.status}: ${await response.text()}`);
    }
    return (await response.json()) as { data: Resource | Resource[]; links?: { next?: string } };
  }

  async function list(path: string): Promise<Resource[]> {
    const resources: Resource[] = [];
    for (let url: string | undefined = path; url !== undefined;) {
      const page = await call(url);
      resources.push(...(page.data as Resource[]));
      url = page.links?.next;
    }
    return resources;
  }

  const requests = await list(
    `/v1/apps/${APP_ID}/analyticsReportRequests?filter[accessType]=ONGOING`,
  );
  let requestId = requests.find((request) => !request.attributes.stoppedDueToInactivity)?.id;
  if (requestId === undefined) {
    const created = await call('/v1/analyticsReportRequests', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'analyticsReportRequests',
          attributes: { accessType: 'ONGOING' },
          relationships: { app: { data: { type: 'apps', id: APP_ID } } },
        },
      }),
    });
    requestId = (created.data as Resource).id;
    console.log(`Apple's reports requested (${requestId}): the first arrive in 1 to 2 days`);
  }

  const reports = await list(
    `/v1/analyticsReportRequests/${requestId}/reports?filter[category]=APP_USAGE&limit=200`,
  );
  let pulledInstances = 0;
  for (const [report, namePattern] of Object.entries(REPORTS)) {
    const found = reports.find((candidate) => namePattern.test(String(candidate.attributes.name)));
    if (found === undefined) {
      console.log(
        `Apple has no report matching ${namePattern}; it has ${reports.map((candidate) => candidate.attributes.name).join(', ')}`,
      );
      continue;
    }
    const instances = (
      await list(`/v1/analyticsReports/${found.id}/instances?filter[granularity]=DAILY&limit=200`)
    ).sort((first, second) =>
      String(first.attributes.processingDate).localeCompare(
        String(second.attributes.processingDate),
      ),
    );
    const { rows: pulled } = await database.query(
      'SELECT id FROM apple_instances WHERE id = ANY($1)',
      [instances.map((instance) => instance.id)],
    );
    const pulledIds = new Set(pulled.map((row) => row.id));
    for (const instance of instances) {
      if (pulledIds.has(instance.id)) continue;
      const segments = await list(`/v1/analyticsReportInstances/${instance.id}/segments?limit=200`);
      const records: Record<string, unknown>[] = [];
      for (const [segmentIndex, segment] of segments.entries()) {
        const download = await fetch(String(segment.attributes.url));
        if (!download.ok) throw new Error(`Apple segment download ${download.status}`);
        const table = parseTable(gunzipSync(Buffer.from(await download.arrayBuffer())).toString());
        table.forEach((columns, place) =>
          records.push({
            instance_id: instance.id,
            segment: segmentIndex,
            place,
            report,
            processing_date: instance.attributes.processingDate,
            day: columns.Date,
            columns,
          }),
        );
      }
      await keepLatestInstance(database, report, instance, records);
      pulledInstances += 1;
    }
  }
  console.log(`Apple's reports pulled at ${new Date().toISOString()}: ${pulledInstances} new`);
}

// Apple repeats a day in later instances: keep only the newest instance's rows, or it counts twice.
async function keepLatestInstance(
  database: Database,
  report: string,
  instance: Resource,
  records: Record<string, unknown>[],
): Promise<void> {
  const days = [...new Set(records.map((record) => record.day))];
  await database.query(
    `DELETE FROM apple_rows WHERE report = $1 AND day = ANY($2::date[])
     AND instance_id <> $3 AND processing_date <= $4`,
    [report, days, instance.id, instance.attributes.processingDate],
  );
  if (records.length > 0) {
    await database.query(
      'INSERT INTO apple_rows SELECT * FROM jsonb_populate_recordset(null::apple_rows, $1) ON CONFLICT DO NOTHING',
      [JSON.stringify(records)],
    );
  }
  await database.query(
    'INSERT INTO apple_instances (id, report, processing_date) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [instance.id, report, instance.attributes.processingDate],
  );
}

export function parseTable(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((line) => line !== '');
  if (lines.length === 0) return [];
  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const [header, ...rows] = lines.map((line) => splitLine(line, delimiter));
  return rows.map((values) =>
    Object.fromEntries(header.map((name, index) => [name, values[index] ?? ''])),
  );
}

function splitLine(line: string, delimiter: string): string[] {
  const values: string[] = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (quoted && character === '"' && line[index + 1] === '"') {
      value += '"';
      index++;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      values.push(value);
      value = '';
    } else {
      value += character;
    }
  }
  values.push(value);
  return values;
}
