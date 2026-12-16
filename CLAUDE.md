# fow

**Terra Cognita** is the app's name; `fow` stays as the repo's and the code's internal name. Use "Terra Cognita" in new issues, PRs and user-facing docs (earlier issues keep "fow"; don't rename them).

A personal fog-of-war world map: the Fog covers everything the user hasn't explored and clears around every place they've been. Domain vocabulary lives in `CONTEXT.md`; decisions in `docs/adr/`.

## Language

- Talk to the user in **Spanish** (rioplatense).
- Everything written to the repo or to GitHub is in **English**: code, identifiers, comments, tests, commit messages, `CONTEXT.md`, ADRs, docs, issues, and PR titles and descriptions.

## Privacy

Real location data never reaches the repo or GitHub: no exports, no database dumps, no excerpts or "anonymized" samples. Tests and fixtures use synthetic data only. See ADR 0003.

## Finishing a feature

A feature is done once the running app shows it, so the user can try it right away. After `npm run check` passes, rebuild and restart the app with `docker compose up -d --build app`, and confirm the new container serves the change (port 4747 answers, and the changed API responds). The compose database holds the user's real History: check against it read-only, and leave Imports to the user.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues for `juanip/fow`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles, using the default label names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
