# aegis-barrage

## Contents

- `game/` — Playable production build ONLY (`game/index.html` is the playable entry point; no dev-only white-screen files).
- `source/` — Clean reproducible source project (`src/`, `public/assets/`, `docs/`, `package.json`, `vite.config.ts`).
- `workflow/` — Complete Skill-driven workflow (`CLAUDE.md`, `.claude/skills/`, `.claude/hooks/`, `stage-triggers/`).
- `trajectories/` — Redacted upstream `mitmproxy` capture JSONL files, frozen prompts, and SHA256 `manifest.json`.
- `quality-report.json` — Automated compliance verification report.

## Run Locally

**Double-click `game/index.html` directly in Chrome / Edge / Safari (Windows / macOS / Linux) — standalone single-file HTML, no local server required.**

To rebuild from source:

```bash
cd source && npm install && npm run build
```

## Production Metadata

- Models observed: deepseek-v4-1-flash-261017, glm-5.4, k3.1-pro
- User input turns: 2 (limit <= 3)
- Captured upstream flows: 1363
- External assets in manifest: 27 (licenses: CC0, project-original)
- Standalone single-file HTML: `True`
- Automated compliance pass: `True`

## Trajectory Format & Audit Notes

- **Trajectory schema (`mitmproxy-http-flow-jsonl/v1`)**: Each line in `trajectories/*.jsonl` is one captured upstream HTTP flow (`request`, `response`, `stage`, `seq`). Transient network disconnects before response completion are preserved verbatim with `response: null` and a `flow_error` message (counts are recorded under `http_status_counts` in `trajectories/manifest.json`).
- **HTTP status summary**: 200: 1362, flow_error: 1.
- **Review snapshot**: `source/docs/final-review.json` and `source/docs/final-review.md` preserve the Stage 5 pre-fix independent review snapshot. All blocking issues listed there were resolved in subsequent fix/polish stages (see `source/docs/progress.md` and the corresponding trajectory files).
- **Verification artifacts**: Transient test/screenshot outputs (`artifacts/`) are omitted from `source/` to keep the source tree clean; they can be regenerated locally via `cd source && npm install && npm test && npm run build`.
