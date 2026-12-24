# Sim Driving Coach

A voice race engineer for sim racing. The app records the simulator's telemetry while you drive, analyses your driving technique and your setup, and answers your questions by voice. At the end of a stint, on request, it prepares a debrief with the Claude API: a short summary with a single suggested change and, if you ask for it, an in-depth analysis.

Supported simulators:

- **RaceRoom Racing Experience** (R3E)
- **Assetto Corsa EVO** (ACE)
- **Automobilista 2** (AMS2)

Windows only, like the three simulators.

## Features

- **Lap-by-lap driving analysis**: every lap is split into 50 m zones and compared with your own baseline, calibrated over the first laps: late braking, late throttle pickup, coasting, brake/throttle overlap, extra steering under braking, TC or ABS firing where they usually don't, overheating brakes. The findings feed the debrief; nothing is read out while you drive.
- **Stint-ready cue**: once the stint has enough laps to judge the setup, the engineer tells you it is time to run the analysis (Azure voice).
- **Voice questions and commands**: one press of a controller button or keyboard key opens the microphone for 5 seconds. Ask the engineer anything, or give a command (`new session`, `close session`, `analyze session`, `acquire setup`).
- **Two-level debrief**: the numbers (lap deltas, convergence, alert counts, driver-aid durations) are computed by the code; Claude explains them without recomputing them. The summary comes first, the deep dive only if you ask for it.
- **Setup advice one change at a time**: first the base setup (brake ducts, brake balance, engine braking, tyre pressures, camber, differential), then the chassis (springs, ride heights and rake, bump stops, third springs, dampers, anti-roll bars, toe, aerodynamics). Each analysis proposes a single change, on the first item that needs fixing. Details (in Italian) in [docs/setup-dalla-telemetria.md](docs/setup-dalla-telemetria.md).
- **Per-game setup loading**: JSON copied from the game (R3E), `.carsetup` files (ACE), setup-screen screenshots read with Claude Vision (AMS2).
- **Session history**: brake, throttle and speed charts per lap, track map, multiple analyses per session and PDF export.
- **Five languages**: UI, voice, voice commands and analysis in English, Italian, German, Spanish and French.

## Installation

Download the latest version from the [Releases](https://github.com/deggesim/sim-driving-coach/releases) page: installer (`sim-driving-coach-setup-X.Y.Z.exe`) or portable build. The installed app notifies you of new versions and downloads them after you confirm.

### What you need

| Service                                                                       | Used for                                         | Without it                                       |
| ----------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------ |
| [Anthropic](https://platform.claude.com) API key                              | Debrief, voice answers, AMS2 setup import        | No analysis and no answers from the engineer     |
| [Azure Speech](https://azure.microsoft.com) key and region (Foundry resource) | Neural voice, speech recognition, voice commands | System voice instead of Azure, no voice commands |

Enter the keys in the **Settings** tab. The app's **Guide** tab explains step by step how to create the accounts and get the keys.

Data (the session database and daily backups) is stored in `Documents\sim-driving-coach`. Set the `SDC_DATA_DIR` environment variable to use a different folder.

## Quick start

1. Start the simulator and get on track.
2. Press **New session**, pick the game and confirm: the app waits for the first data from the simulator.
3. Load the setup from **Setup management** or with the `acquire setup` voice command.
4. Drive: laps are added to the table, and the engineer tells you when the stint is ready to analyse.
5. Press **Run analysis** for the summary, then **Show deep-dive analysis** if you want the details.
6. End the session when you are done; you can reopen it from the session list.

## Development

Electron + React 19 + TypeScript (strict), bundled with electron-vite, SQLite through `better-sqlite3`, simulator shared memory read through `koffi`.

```powershell
npm install
npm run rebuild:native   # required after every npm install: builds better-sqlite3 for Electron
npm run dev              # starts the app in development mode
```

| Script                   | What it does                                                       |
| ------------------------ | ------------------------------------------------------------------ |
| `npm run dev:debug`      | Like `dev`, with the channel log saved to `logs/`                  |
| `npm run typecheck`      | Type-checks main and renderer                                      |
| `npm run lint`           | ESLint on the whole project                                        |
| `npm run format`         | Prettier on the whole project                                      |
| `npm run selfcheck`      | Assert-based self-checks (struct offsets, prompts, session stats…) |
| `npm run fallow:check`   | Dead code, unused exports, unresolved imports                      |
| `npm run build:electron` | Distributable build in `release/`                                  |

There is no test runner: all five checks must pass before every commit.

```powershell
npm run typecheck && npm run lint && npm run format:check && npm run selfcheck && npm run fallow:check
```

The `pre-commit` hook (husky + lint-staged) runs lint and `fallow:check` when the commit touches TypeScript files.

### Releases

Releases are automated with semantic-release: every push to `master` computes the version from [Conventional Commits](https://www.conventionalcommits.org/), updates `CHANGELOG.md`, tags the commit and publishes the installer in the GitHub Release. Pull requests are squash-merged with a conventional title (`feat: …`, `fix: …`). Do not edit `version` or `CHANGELOG.md` by hand.

### Developer documentation

- [CLAUDE.md](CLAUDE.md): architecture, design decisions not to change, known pitfalls.
- [src/main/CLAUDE.md](src/main/CLAUDE.md), [src/renderer/CLAUDE.md](src/renderer/CLAUDE.md), [src/shared/CLAUDE.md](src/shared/CLAUDE.md): per-layer file catalogue.
- [docs/superpowers/](docs/superpowers/): feature specs and implementation plans.
- [CHANGELOG.md](CHANGELOG.md): version history.
