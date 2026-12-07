# Record of processing activities (GDPR Art. 30)

**Summary:** Green Friends processes data about other people in two ways: the opt-in Usage data and Crash reports that the App Store build sends from version 1.1 (ADR-0013, spec #113), and the emails people send to its contact address. This record describes both as Art. 30(1) asks; [`/privacy`](https://your-green-friends.com/privacy) is the matching Art. 13 notice. Update both, and the date below, whenever the allowlist (`src/core/allowlist.ts`), a processor or a retention period changes.

Last reviewed 7 December 2026.

| Art. 30(1) | Usage data and Crash reports |
| --- | --- |
| **(a) Controller** | Guillem Arias, maker of Green Friends, greenfriends@gariasf.com. No joint controller, no representative, no DPO (not required: no large-scale monitoring or special categories). |
| **(b) Purposes** | Find and fix crashes and errors per release; count active phones and how many come back; see which features are used and whether care is logged on time; find gaps in the plant catalog; decide on languages, regions and season defaults. Totals only, never a person. |
| **Legal basis** | Consent: GDPR Art. 6(1)(a), and ePrivacy Art. 5(3) (in Spain, LSSI Art. 22.2) for keeping the sharing file on the phone and reading the Garden database's creation day. Asked once in the app, two switches, withdrawn by turning them off. The consent version rides on every batch. |
| **(c) Data subjects** | People who use the App Store build and turn on Share usage or Share crash reports. |
| **(c) Data** | The events and fields the allowlist takes, listed in full on `/privacy`: day-level dates, bucketed counts, catalog ids, enumerated outcomes, and for Crash reports a scrubbed error name, message, code positions and screen kind. No ID, name, Note, photo, typed text or IP is stored, and no time of day is sent (Analytics Engine stamps each row with its arrival time), so the stored data is meant to be anonymous (Recital 26). The IP address is personal data while a request is in flight: used to deliver it and as a rate-limit key, never written. No special categories. |
| **(d) Recipients** | Cloudflare, Inc., processor (DPA in its self-serve terms): the collector Worker, Workers Analytics Engine, Workers KV (first-sighting marks: a hash of app version, build, channel, crash kind, name and top frames, holding the crash's day) and Email Routing (the first-sighting email to the controller). Zoho Corporation, processor: Zoho Mail, the mailbox behind greenfriends@gariasf.com, where the first-sighting emails arrive. The controller's own server receives a copy. No other recipient. |
| **(e) Transfers** | To the United States through Cloudflare: EU-US Data Privacy Framework (Cloudflare is certified) and the SCCs in Cloudflare's DPA. Through Zoho (a US-data-centre account, `mx.zoho.com`): the SCCs in Zoho's DPA. |
| **(f) Retention** | Analytics Engine: 3 months (Cloudflare's fixed retention). Controller's server: raw events 25 months, then daily counts only. First-sighting marks in KV: kept until deleted by hand. First-sighting emails: 90 days. On the phone: until a switch goes off (its queue) or Erase all data (everything). |
| **(g) Security** | HTTPS only; the collector refuses anything outside the allowlist, over 64 KB or 200 events, and rate-limits per IP (Worker binding and a WAF rule); Workers logs off; scrubbing on the phone before anything is queued; the controller's dashboards only behind Cloudflare Access with a one-time code (#123). |

| Art. 30(1) | Emails to the contact address |
| --- | --- |
| **(a) Controller** | As above. |
| **(b) Purposes** | Answer questions and support requests sent to greenfriends@gariasf.com. |
| **Legal basis** | Legitimate interest in answering what's asked: GDPR Art. 6(1)(f). |
| **(c) Data subjects** | Anyone who writes to the contact address. |
| **(c) Data** | Their email address and name as their mail program sends them, and whatever they write or attach. |
| **(d) Recipients** | Zoho Corporation, processor: Zoho Mail, the mailbox behind the address. No other recipient. |
| **(e) Transfers** | To the United States through Zoho (a US-data-centre account): the SCCs in Zoho's DPA. |
| **(f) Retention** | 12 months after the conversation ends, then deleted. |
| **(g) Security** | Zoho Mail's account security; the address appears on the website only through a script, never in the served HTML. |

**Not in this record:**

- **Sync and Identify** reach the relay only from the owner's own builds (ADR-0012), with the owner's own Garden: household processing, outside the GDPR (Art. 2(2)(c)).
- **The website** at your-green-friends.com sets no cookie, runs no analytics, and its Worker keeps no logs; Cloudflare's own zone analytics are aggregate.
- **No DPIA:** no high risk under Art. 35 (anonymous, bucketed, opt-in, no profiling).

## Open questions

1. Zoho's DPA isn't automatic: request it from Zoho (its privacy policy's DPA form, or legal@zohocorp.com naming the US data centre) and sign it, since both tables rely on its SCCs. Alternatively, Zoho moves a US account to its EU data centre on request, which would remove the transfer. Owner.
