# Frenata trattenuta → pressione freni — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the setup ladder's step 2 proposes "reduce the brake pressure" when the driver stopped using full pedal after front lock-ups, and a pressure fix is named "brake pressure" everywhere (model, voice).

**Architecture:** pure TypeScript inside `computeSetupLadder` (`src/main/coach/setup-ladder.ts`), reading existing `ZoneData` fields (`maxBrakePct`, `maxGLon`, `lockFramesFront`) of the last setup segment. No new channel, column, IPC or prompt text: the step label and reason flow to the prompt, the Level-1 schema (`allowedSetupAdjustments` uses `label`) and the "stint ready" cue as today.

**Tech Stack:** TypeScript strict, assert-based self-checks (`npm run selfcheck`), i18next locales.

**Spec:** `docs/superpowers/specs/2026-12-15-frenata-trattenuta-design.md`

## Global Constraints

- Thresholds are named constants at the top of `setup-ladder.ts`: `HELD_BRAKE_ON = 0.3`, `FULL_PEDAL = 0.95`, `HELD_PEDAL_DROP = 0.05`, `HELD_DECEL_KEEP = 0.9`.
- Reasons are English data; numbers via the existing `pct()` (`"94 %"`), decelerations `toFixed(2)` + `" g"`.
- No forbidden procedure words in reasons (ladder, step N, sequence, Frezza…).
- Every new locale key in all five `src/shared/locales/*.json` (`locales.selfcheck.ts`).
- Arrow functions only, no `class`, `type` over `interface`.
- **No commit without the user's explicit OK** (user rule): each task ends by asking.
- Gate before asking to commit: `npm run typecheck && npm run lint && npm run format:check && npm run selfcheck && npm run fallow:check` (format:check may warn only on the untracked `AGENTS.md`).

## Review Focus

1. Driver still at full pedal on the judged laps (≥ 95 %) after a cold lock → no fix (lock was the cold tyres). Test in Task 2.
2. Braking point present in only one judged lap (shortened lap, off-track) → no fix: needs ≥ 2 judged laps at that point. Test in Task 2.
3. Laps with no `maxGLon` (old or partial recordings) → no fix, never a `NaN` in the reason. Test in Task 2.
4. Brake point start shifting by one 50 m zone between laps → still the same point (±1 zone). Test in Task 2.
5. Existing fixtures (`okZone`, `maxBrakePct 0.5`) must not change verdict: the whole self-check suite stays green unchanged except the asserts this plan adds. Checked by the gate.

---

### Task 1: "brake pressure" label for pressure fixes

**Files:**
- Modify: `src/main/coach/setup-ladder.ts` (step 2 both-axles branch ~line 594; `stintReadyMessage` ~line 845)
- Modify: `src/shared/locales/{de,en,es,fr,it}.json` (`coach.step`)
- Test: `src/main/coach/setup-ladder.selfcheck.ts`

**Interfaces:**
- Produces: step 2 `label === "brake pressure"` whenever its fix moves `Brake Pressure`; locale key `coach.step.brakePressure`. Task 2 reuses both.

- [ ] **Step 1: Write the failing asserts** in `setup-ladder.selfcheck.ts`, after the existing `bothLock` asserts (~line 287):

```ts
assert.equal(bothLock.label, "brake pressure", "a pressure fix is named by its lever");
assert.equal(stepOf(frontLock, 2).label, "brake bias");
```

and in the `stintReadyMessage` block, inside `setLanguage("it")` (~line 736):

```ts
assert.ok(
  readyOf(5, okZone({ lockFramesFront: 8, lockFramesRear: 6 }))?.includes(
    "Prima correzione: pressione freni.",
  ),
);
```

- [ ] **Step 2: Run** `npm run selfcheck` — Expected: FAIL on the `bothLock.label` assert.

- [ ] **Step 3: Implement.** In the both-axles branch use label `"brake pressure"` (a local `const LP = "brake pressure"` next to `L`). In `stintReadyMessage`, the step key becomes `current.label === "brake pressure" ? "brakePressure" : STEP_KEYS[current.n - 1]`. Add `coach.step.brakePressure`: it `"pressione freni"`, en `"brake pressure"`, de `"Bremsdruck"`, es `"presión de frenado"`, fr `"pression de freinage"`.

- [ ] **Step 4: Run** `npm run selfcheck` — Expected: all self-checks pass.

- [ ] **Step 5: Gate, then ask the user** before `git commit` (message file + `git commit -F`): `fix(coach): name a brake-pressure fix by its lever`.

---

### Task 2: held-braking rule in step 2

**Files:**
- Modify: `src/main/coach/setup-ladder.ts` (constants block; new helpers after `judgedOf`; step 2 no-ABS branch before the final `ok`)
- Modify: `src/main/CLAUDE.md` (`setup-ladder.ts` entry: one sentence on the held-braking fix)
- Test: `src/main/coach/setup-ladder.selfcheck.ts` (new block after "Step 2 without ABS")

**Interfaces:**
- Consumes: label `"brake pressure"` (Task 1).
- Produces (module-private, not exported):
  - `type BrakingPoint = { zone: number; dist: number; pedal: number; gLon: number | null; lockFront: number }`
  - `brakingPoints(zones: ZoneData[]): BrakingPoint[]` — runs of zones with consecutive `zone` indexes (sorted) and `maxBrakePct > HELD_BRAKE_ON`; `pedal` = max `maxBrakePct`, `gLon` = max `maxGLon` (null if no zone has it), `lockFront` = Σ `lockFramesFront` (absent = 0), `zone`/`dist` of the first zone.
  - `heldBraking(warmup: Lap[], judged: Lap[]): string | null` — the data text, or null.

- [ ] **Step 1: Write the failing asserts.** Helpers in the self-check: `warm(t)` overrides `avgTyreTempCenterC` with `[t,t,t,t]` on every zone of a lap (six laps at 60, 70, 86, 86, 86, 86 °C → judged = laps 4, 5, 6; warm-up = laps 1, 2, 3). Each lap has `okZone()` at zone 0 plus a braking point at zone 10 (`dist: 500`, built with `okZone({ zone: 10, dist: 500, … })`). Cases, all through `computeSetupLadder(laps, new Map(), { fixedSetup: false })`:

  - **held** — warm-up laps 2-3: `maxBrakePct 1, maxGLon 1.69, lockFramesFront 20`; judged laps: `maxBrakePct 0.94, maxGLon 1.62, lockFramesFront 0`. Expect step 2 `status "fix"`, `label "brake pressure"`, `moves` deep-equal `[{ param: "Brake Pressure", dir: "down" }]`, `current === 2`, reason includes `"@500m"`, `"94 %"`, `"1.62 g vs 1.69 g"`, `"reduce the brake pressure by 6 points, then redo the bias"`.
  - **less braking** — judged `maxGLon 1.40` vs lock 1.70 → step 2 `ok`, label `"brake bias"`.
  - **still full pedal** — judged `maxBrakePct 0.98` → `ok`.
  - **one judged lap at the point** — zone 10 removed from judged laps 5 and 6 → `ok`.
  - **no gLon** — same as held but no `maxGLon` anywhere → `ok`, reason without `"NaN"`.
  - **shifted start** — judged laps' point at `zone: 11, dist: 550` → still `fix`.
  - **warm lock** — judged `lockFramesFront 20` at zone 10 (share > 5 %) → today's bias fix: label `"brake bias"`, move `Brake Bias up`.
  - **ABS** — judged zones carry `absHardBrakeFrames: 5` → ABS branch, label `"brake bias"`, no `Brake Pressure` move.
  - **R3E at minimum** — held case with `game: "r3e"`, `setupParams: [{ category: "Brakes", parameter: "Brake Pressure", value: "80 %", limit: "min" }, { category: "Brakes", parameter: "Brake Bias", value: "52.00/48.00%" }]` → step 2 `ok`, reason ends with `"already at end of range"`.

- [ ] **Step 2: Run** `npm run selfcheck` — Expected: FAIL on the held case.

- [ ] **Step 3: Implement `brakingPoints` and `heldBraking` in `setup-ladder.ts`.** `heldBraking` algorithm (not determined by the signature):

```
lockPoints = warm-up braking points with lockFront > 0 and pedal ≥ FULL_PEDAL
for each distinct lock zone z0 (first occurrence order):
  locks   = lockPoints within ±1 zone of z0
  matches = per judged lap, its braking point within ±1 zone of z0 (at most one per lap)
  skip if matches.length < MIN_JUDGED_LAPS
  skip if any match has lockFront > 0
  pedal = mean(match.pedal); skip if pedal > 1 − HELD_PEDAL_DROP (+1e-9)
  skip if any gLon is null (locks or matches)
  g = mean(match.gLon), g0 = mean(lock.gLon); skip if g < HELD_DECEL_KEEP × g0
  candidate {dist of z0's first lock point, pedal, g, g0}
pick the candidate with the lowest pedal; null if none
text: `front locked at full pedal before the tyres settled (@${dist}m); on the judged laps the pedal stops at ${pct(pedal)} with the same deceleration (${g.toFixed(2)} g vs ${g0.toFixed(2)} g)`
```

- [ ] **Step 4: Wire it into step 2.** Warm-up laps = laps of `seg` not in `judged` (by `id`). In the no-ABS branch, where it now returns `step(2, L, "ok", data)`, call `heldBraking`; if non-null return `step(2, "brake pressure", "fix", `${data}; ${held} → reduce the brake pressure by ${n} ${n === 1 ? "point" : "points"}, then redo the bias`, [{ param: "Brake Pressure", dir: "down" }])` with `n = max(1, round((1 − pedal) × 100))` (my call, not in the spec: pressure × pedal gives the same force at full pedal; 94 % → 6 points). `heldBraking` returns the pedal too if needed: widen its return to `{ text: string; pedal: number } | null`.

- [ ] **Step 5: Run** `npm run selfcheck` — Expected: all pass.

- [ ] **Step 6: Check on real data.** Rerun the throwaway script `C:\Users\simon\AppData\Local\Temp\claude\s\381084418313\scratchpad\q10.py`: only R3E session 84 fires. (Same rule; it confirms the thresholds, not the TS code.)

- [ ] **Step 7: Update `src/main/CLAUDE.md`** `setup-ladder.ts` entry: "Without ABS and with clean judged laps, step 2 also fixes **held braking**: a front lock at ≥ 95 % pedal on a warm-up lap of the segment, and at the same braking point (±1 zone) the judged laps stop at ≤ 95 % with ≥ 90 % of the deceleration → `Brake Pressure` down by the unused pedal points, label "brake pressure" (session R3E 84, Druids, 2026-12-14)."

- [ ] **Step 8: Gate, then ask the user** before `git commit`: `feat(coach): propose lower brake pressure when the driver holds back the pedal`.
