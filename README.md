# Project Doctor — Why Won't Your App Start?

![Project Doctor logo](logo.png)

**Your app worked yesterday. Today it won't start, and the error tells you nothing.** Project Doctor runs a systematic health check instead of guessing: runtime versions against your project's own pins, dependency state, `.env` key parity, port conflicts, stale build artifacts, and git hygiene. Every blocker ships with the exact command that fixes it. Secret values are never read or printed — `.env` checks compare key names only.

## Get it free on Agensi

**→ [Project Doctor on Agensi (free)](https://www.agensi.io/r/MASBOY?to=/skills/project-doctor-why-wont-your-app-start)** — install it in your agent and ask "why won't this project start?" This repo contains the full free skill package — `skills/project-doctor/SKILL.md`, the zero-dependency diagnostic script, and real example runs.

Links to Agensi on this page are affiliate links — if you join through them, I earn a commission on purchases for 6 months at no extra cost to you.


## What it checks

| Check | Blocker when | Notes |
|---|---|---|
| Runtime version vs `engines.node` / `requires-python` | Version outside the declared range | Handles `>=`, `^`, `~`, exact, and `\|\|` ranges |
| Lockfile | — (warning) | Missing = irreproducible installs; multiple = mixed managers |
| Dependencies | `node_modules` absent with declared deps | Counts declared vs installed packages |
| `.env` parity vs `.env.example` | `.env` missing, or keys missing | Key **names only** — values are never read or printed; placeholder values flagged as warnings |
| `.env` tracked by git | Yes | Untrack + rotate advice |
| Ports referenced in dev scripts | — (warning) | Live TCP probe on localhost |
| Build artifacts | — (note) | `dist`/`build`/`.next`/`out` presence when a build script exists |
| Python virtualenv | — (warning) | `.venv`/`venv`/`env` presence |
| Git working tree | — (note) | Uncommitted changes make failures hard to reproduce |

## The verdicts

- 🔴 **BLOCKED** — at least one blocker: the project cannot start until it is fixed (missing `.env`, missing `node_modules`, wrong runtime major, `.env` tracked by git).
- 🟡 **DEGRADED** — it may start, but warnings predict pain: no lockfile, placeholder env values, port already in use, incomplete installs.
- 🟢 **HEALTHY** — every check passed. If the project still won't start after a clean doctor run, the bug is in the code, not the environment.

Every verdict ships its fix commands, and the loop is diagnose → fix → re-diagnose until HEALTHY or the remaining failure is provably a code bug.

## Real proof — run on real projects, 2 Dec 2026

**PredArena (a real Next.js + Solana app):** 🔴 BLOCKED — 1 blocker, 4 pass. The blocker: `.env` missing while `.env.example` declares 2 variables (`PREDARENA_BUILDER_SECRET`, `NEXT_PUBLIC_SOLANA_RPC_URL`). Fix printed: `cp .env.example .env`. Passes: pnpm lockfile present, all 16 declared dependencies installed, `.next` build output present, clean working tree.

**Token Launch Radar scripts (a real Node skill package):** 🟡 DEGRADED — Node v24.22.1 satisfies `engines ">=22.18"`, build output present, but no lockfile: installs are not reproducible.

Raw evidence: [`demo-evidence/predarena/doctor.json`](demo-evidence/predarena/doctor.json), [`demo-evidence/token-radar-scripts/doctor.json`](demo-evidence/token-radar-scripts/doctor.json).

## Install

**As an agent skill:** copy `skills/project-doctor/` (SKILL.md and scripts/) into your agent's skills folder, or install Project Doctor from [Agensi](https://www.agensi.io/r/MASBOY?to=/skills/project-doctor-why-wont-your-app-start) — then ask your agent why the project won't start.

**Standalone:** requires Node.js 22 or newer. Zero dependencies, no network.

```sh
node skills/project-doctor/scripts/doctor.mjs <project-dir> [--out <dir>]
```

Exit code 1 when blockers exist (so it can gate CI or a setup script), 0 otherwise. With `--out` it also writes `doctor.json` for machine consumption.

## Honest limits

- It verifies that env keys *exist*, not that their values are valid — a wrong API key passes parity and fails at runtime.
- Port probing covers localhost only; it cannot see cloud IAM, VPC, or remote database issues.
- Version-range parsing covers common forms; exotic ranges are reported as unproven rather than guessed.
- It diagnoses environment and setup. It does not debug application code.

## Pair it with

Project Doctor gets your app running; [Code Review Lite](https://www.agensi.io/r/MASBOY?to=/skills/code-review-lite-catch-secrets-before-you-commit) (free) checks the code that runs — secrets, silent catches, oversized files — in 60 seconds, and [Code Review Pro](https://www.agensi.io/r/MASBOY?to=/skills/code-review-pro-blockers-risks-and-nits-line-by-line) gives the full severity-ranked review before you merge. Start with the doctor, ship with the review. All of Mas Boy's skills: [agent-skills-by-masboy](https://github.com/masboyalexandria/agent-skills-by-masboy) · [Agensi creator profile](https://www.agensi.io/r/MASBOY?to=/creators/masboyalexandria).

## License

MIT — see [LICENSE](LICENSE).
