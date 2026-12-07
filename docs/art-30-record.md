# Record of processing activities (GDPR Art. 30)

**Summary:** Green Friends processes data about other people in one way: the opt-in Usage data and Crash reports that the App Store build sends from version 1.1 (ADR-0013, spec #113). This record describes it as Art. 30(1) asks; [`/privacy`](https://your-green-friends.com/privacy) is the matching Art. 13 notice. Update both, and the date below, whenever the allowlist (`src/core/allowlist.ts`), a processor or a retention period changes.

Last reviewed 7 December 2026.

| Art. 30(1) | Usage data and Crash reports |
| --- | --- |
| **(a) Controller** | Guillem Arias, maker of Green Friends, greenfriends@gariasf.com. No joint controller, no representative, no DPO (not required: no large-scale monitoring or special categories). |
| **(b) Purposes** | Find and fix crashes and errors per release; count active phones and how many come back; see which features are used and whether care is logged on time; find gaps in the plant catalog; decide on languages, regions and season defaults. Totals only, never a person. |
| **Legal basis** | Consent: GDPR Art. 6(1)(a), and ePrivacy Art. 5(3) (in Spain, LSSI Art. 22.2) for keeping the sharing file on the phone and reading the Garden database's creation day. Asked once in the app, two switches, withdrawn by turning them off. The consent version rides on every batch. |
| **(c) Data subjects** | People who use the App Store build and turn on Share usage or Share crash reports. |
| **(c) Data** | The events and fields the allowlist takes, listed in full on `/privacy`: day-level dates, bucketed counts, catalog ids, enumerated outcomes, and for Crash reports a scrubbed error name, message, code positions and screen kind. No ID, name, Note, photo, typed text or IP is stored, and no time of day is sent (Analytics Engine stamps each row with its arrival time), so the stored data is meant to be anonymous (Recital 26). The IP address is personal data while a request is in flight: used to deliver it and as a rate-limit key, never written. No special categories. |
| **(d) Recipients** | Cloudflare, Inc., processor (DPA in its self-serve terms): the collector Worker, Workers Analytics Engine, Workers KV (first-sighting marks: a hash of app version, build, channel, crash kind, name and top frames, holding the crash's day) and Email Routing (the first-sighting email to the controller). The controller's own server receives a copy. No other recipient. |
| **(e) Transfers** | To the United States through Cloudflare: EU-US Data Privacy Framework (Cloudflare is certified) and the SCCs in Cloudflare's DPA. |
| **(f) Retention** | Analytics Engine: 3 months (Cloudflare's fixed retention). Controller's server: raw events 25 months, then daily counts only. First-sighting marks in KV: kept until deleted by hand. On the phone: until a switch goes off (its queue) or Erase all data (everything). |
| **(g) Security** | HTTPS only; the collector refuses anything outside the allowlist, over 64 KB or 200 events, and rate-limits per IP (Worker binding and a WAF rule); Workers logs off; scrubbing on the phone before anything is queued; the controller's dashboards only behind Cloudflare Access with a one-time code (#123). |

**Not in this record:**

- **Sync and Identify** reach the relay only from the owner's own builds (ADR-0012), with the owner's own Garden: household processing, outside the GDPR (Art. 2(2)(c)).
- **The website** at your-green-friends.com sets no cookie, runs no analytics, and its Worker keeps no logs; Cloudflare's own zone analytics are aggregate.
- **No DPIA:** no high risk under Art. 35 (anonymous, bucketed, opt-in, no profiling).

## Open questions

1. Support email: people who write to greenfriends@gariasf.com send their address and message. Should it get a row here and a line in `/privacy`, with a retention period? Owner.
2. The first-sighting email lands in the mailbox behind greenfriends@gariasf.com, whose provider is a recipient too. Name it here and in `/privacy`, and set how long those emails are kept? Owner.
3. Raw-event deletion at 25 months is built (#122, `docs/agents/stats.md`) and starts once the stack runs on the Umbrel; until then the data sits only in Analytics Engine, which keeps 3 months. Owner, at the stack's first deploy.
