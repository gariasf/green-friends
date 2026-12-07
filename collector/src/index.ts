import {
  BATCH_MAX_BYTES,
  ENVELOPE_FIELDS,
  EVENT_FIELDS,
  batchProblem,
  type CrashEvent,
  type Envelope,
} from '../../src/core/allowlist';

const ALERT_FROM = { name: 'Green Friends collector', email: 'alerts@your-green-friends.com' };
const ALERT_TO = 'greenfriends@gariasf.com';
const ALERT_FRAME_COUNT = 5;
const ALERTS_PER_DAY = 10;
const DAY_SECONDS = 24 * 60 * 60;

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    if (new URL(request.url).pathname !== '/v1/batch') return status(404);
    if (request.method !== 'POST') return status(405);
    // The IP keys the limiter and goes nowhere else: never into a data point, never into a log.
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip !== null && !(await env.LIMITER.limit({ key: ip })).success) return status(429);
    // The runtime holds a body to its Content-Length, so the header bounds the read.
    const contentLength = request.headers.get('Content-Length');
    if (contentLength === null) return status(411);
    if (!(Number(contentLength) <= BATCH_MAX_BYTES)) return status(413);

    let batch: unknown;
    try {
      batch = await request.json();
    } catch {
      return status(400);
    }
    const problem = batchProblem(batch);
    if (problem !== null) return new Response(problem, { status: 400 });
    for (const point of dataPoints(batch as Envelope)) env.EVENTS.writeDataPoint(point);
    context.waitUntil(alertNewCrashes(batch as Envelope, env));
    return status(204);
  },
} satisfies ExportedHandler<Env>;

function dataPoints(batch: Envelope): AnalyticsEngineDataPoint[] {
  const envelope: Record<string, unknown> = batch;
  const shared = Object.keys(ENVELOPE_FIELDS).map((key) => String(envelope[key]));
  return batch.events.map((event, place) => {
    const fields: Record<string, unknown> = event.fields;
    return {
      indexes: [event.name],
      blobs: [
        ...shared,
        event.day,
        ...Object.keys(EVENT_FIELDS[event.name]).map((key) => blob(fields[key])),
      ],
      doubles: [place],
    };
  });
}

async function alertNewCrashes(batch: Envelope, env: Env): Promise<void> {
  const crashes = new Map<string, CrashEvent>();
  for (const event of batch.events) {
    if (event.name === 'crash') crashes.set(await sightingKey(batch, event), event);
  }
  if (crashes.size === 0) return;
  const countKey = `alerts:${new Date().toISOString().slice(0, 10)}`;
  const sentBefore = Number(await env.SIGHTINGS.get(countKey));
  let sentToday = sentBefore;
  try {
    for (const [key, crash] of [...crashes].slice(0, ALERTS_PER_DAY)) {
      if (sentToday >= ALERTS_PER_DAY) return;
      if ((await env.SIGHTINGS.get(key)) !== null) continue;
      await env.ALERTS.send(crashEmail(batch, crash));
      sentToday += 1;
      await env.SIGHTINGS.put(key, crash.day);
    }
  } finally {
    // KV takes one write a second to a key, so the count is written once a batch.
    if (sentToday > sentBefore) {
      await env.SIGHTINGS.put(countKey, String(sentToday), { expirationTtl: 2 * DAY_SECONDS });
    }
  }
}

async function sightingKey(batch: Envelope, { fields }: CrashEvent): Promise<string> {
  const { appVersion, build, channel } = batch;
  const identity = [appVersion, build, channel, fields.kind, fields.name];
  const text = JSON.stringify([...identity, fields.frames.slice(0, ALERT_FRAME_COUNT)]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0'));
  return `crash:${hex.join('')}`;
}

function crashEmail(batch: Envelope, { fields }: CrashEvent): EmailMessageBuilder {
  const build = `${batch.appVersion} (${batch.build}), ${batch.channel}`;
  return {
    from: ALERT_FROM,
    to: ALERT_TO,
    subject: `New crash in ${build}: ${fields.kind} ${fields.name}`,
    text: [
      'A crash seen for the first time in this build.',
      '',
      `Kind: ${fields.kind}`,
      `Build: ${build}`,
      `Error: ${fields.name}`,
      `Message: ${fields.message}`,
      `Screen: ${fields.screen}`,
      'Top frames:',
      ...fields.frames.slice(0, ALERT_FRAME_COUNT).map((frame) => `  ${frame}`),
      '',
    ].join('\n'),
  };
}

function blob(value: unknown): string {
  return Array.isArray(value) ? value.join('\n') : String(value);
}

function status(code: number): Response {
  return new Response(null, { status: code });
}
