import pg from 'pg';

import { appStoreKey, pullAppleReports } from './apple.ts';
import { archive, type Cloudflare, type DataPoint } from './archive.ts';

const HOUR_MS = 60 * 60 * 1000;
const accountApi = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}`;
const headers = { Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` };

const cloudflare: Cloudflare = {
  async sql(query) {
    const response = await fetch(`${accountApi}/analytics_engine/sql`, {
      method: 'POST',
      headers,
      body: query,
    });
    if (!response.ok) throw new Error(`SQL API ${response.status}: ${await response.text()}`);
    return ((await response.json()) as { data: DataPoint[] }).data;
  },
  async sourceMap(build) {
    const response = await fetch(
      `${accountApi}/r2/buckets/green-friends-source-maps/objects/${build}.map`,
      { headers },
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`R2 ${response.status} for ${build}.map`);
    return response.text();
  },
};

// node-postgres reads PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
const database = new pg.Pool();

const key = appStoreKey(process.env);
if (key === null) console.log("Apple's reports skipped: no App Store Connect key in the stack");

async function run(): Promise<void> {
  try {
    await archive({ database, cloudflare, now: new Date() });
    console.log(`archived at ${new Date().toISOString()}`);
  } catch (error) {
    console.error(error);
  }
  if (key === null) return;
  try {
    await pullAppleReports({ database, fetch, key });
  } catch (error) {
    console.error(error);
  }
}

await run();
setInterval(run, HOUR_MS);
