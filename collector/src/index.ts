import {
  BATCH_MAX_BYTES,
  ENVELOPE_FIELDS,
  EVENT_FIELDS,
  batchProblem,
  type Envelope,
} from '../../src/core/allowlist';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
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

function blob(value: unknown): string {
  return Array.isArray(value) ? value.join('\n') : String(value);
}

function status(code: number): Response {
  return new Response(null, { status: code });
}
