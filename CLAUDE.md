# green friends

## Agent skills

### Issue tracker

Issues are tracked as GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default label vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Expo / React Native

Versioned-docs-first rules, commands, and house rules for the app code, and the way to its topic docs (screens, what goes online, data, native config). See `docs/agents/expo.md`.

### Relay

Sync's Cloudflare Worker in `relay/`: routes, commands, deploys and never committing a token. See `docs/agents/relay.md`.

### Collector

The Worker in `collector/` that takes the phone's Usage data and Crash reports: its route, the allowlist it shares with the app, commands, deploys, and no logs or IP. See `docs/agents/collector.md`.

### Stats

The stack in `ops/stats/` on the owner's Umbrel: Postgres; the archiver, which pulls the collector's data every hour, reads crash frames with the build's source map, and keeps raw rows 25 months, and App Store Connect's daily reports; Grafana's dashboards at `stats.your-green-friends.com` through a tunnel behind Access; its tables, dashboards, Portainer deploy and secrets. See `docs/agents/stats.md`.

### Web view

Sync's read-only Web view at `/app/` and the public landing page at `/`, both in `web/`: how the Web view runs `src/core` over sql.js, the landing page's words and search setup, commands, deploys. See `docs/agents/web.md`.

### App Store

Store builds and releases: the archive that carries no app token (ADR-0012), its token check, its source map and reading a Crash report with it, upload, and the listing's choices. See `docs/agents/app-store.md`.
