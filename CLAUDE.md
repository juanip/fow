# fow

A personal fog-of-war world map: the Fog covers everything the user hasn't explored and clears around every place they've been. Domain vocabulary lives in `CONTEXT.md`; decisions in `docs/adr/`.

## Language

- Talk to the user in **Spanish** (rioplatense).
- Everything written to the repo or to GitHub is in **English**: code, identifiers, comments, tests, commit messages, `CONTEXT.md`, ADRs, docs, issues, and PR titles and descriptions.

## Privacy

Real location data never reaches the repo or GitHub: no exports, no database dumps, no excerpts or "anonymized" samples. Tests and fixtures use synthetic data only. See ADR 0003.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues for `juanip/fow`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles, using the default label names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
