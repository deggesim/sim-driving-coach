# Sensazioni di guida — piano di implementazione

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un pulsante "Sensazioni di guida" accanto a "Esegui analisi": il pilota sceglie sintomo, fase e tipo di curva e riceve **una** modifica di setup, decisa in TypeScript incrociando la tabella Excel, il setup caricato, la telemetria e la correzione di base corrente. La risposta viene salvata come commento dell'ultima analisi.

**Architecture:** Un modulo puro `src/main/coach/driver-feel.ts` contiene la tabella dei rimedi trascritta dall'Excel, il riconoscimento delle leve nei setup dei tre giochi, la scelta del rimedio (`pickRemedy`) e il conteggio dalla telemetria (`feelTelemetry`). `session-coach.ts` aggiunge `driverFeel`: calcola le stats, chiede a Claude solo il testo e salva il commento. Il resto è IPC (`session:driverFeel`), un'azione nello store e una modale React.

**Tech Stack:** TypeScript strict, Electron (main/preload), React + react-bootstrap, Zustand, `@anthropic-ai/sdk`, i18next, self-check assert-based.

**Spec:** `docs/superpowers/specs/2026-12-08-sensazioni-guida-design.md`

## Global Constraints

- Arrow functions only, niente `class`, `type` e non `interface`, named exports, import relativi (`.js` nel main).
- Tutti i testi utente passano da chiavi i18next presenti in **tutti e cinque** i file `src/shared/locales/{de,en,es,fr,it}.json` (`locales.selfcheck.ts`).
- I prompt per Claude sono in inglese; la lingua della risposta arriva solo da `outputLanguageBlock(lang, "comment")`.
- Il testo non nomina mai la procedura (scaletta, passo N, quadro, Frezza… — `analysis.forbidden`): si nomina la regolazione.
- Una sola modifica proposta. Leva e direzione si decidono in TS; Claude scrive soltanto.
- Entità della modifica: `"one click"` per le leve a click o a passi; `"direction only"` per le leve in percentuale (ripartitore, bloccaggi del differenziale, o valore con `%`) e quando manca il setup. Se la proposta è la correzione di base, si usa la cifra del suo `reason`.
- Modello: `anthropicModel` (lo stesso `model` di `createSessionCoachEngine`), non in streaming.
- Gate prima di ogni commit: `npm run typecheck && npm run lint && npm run format:check && npm run selfcheck && npm run fallow:check`.
- **Commit solo dopo una conferma esplicita dell'utente** (regola globale dell'utente). I messaggi multi-riga vanno passati con `git commit -F <file>`.

## Review Focus

1. **Nomi AMS2 liberi da Claude Vision:** "Anti-Roll Bar" con categoria `Front` deve valere come barra anteriore, non posteriore. Test nel Task 1.
2. **Nomi simili ma diversi:** ACE "Effective Camber" non è la campanatura, "Fast Rebound" non è il rebound lento, "Toe-In Angle" senza asse non è la convergenza anteriore. Test nel Task 1.
3. **Celle Excel con un rimedio ripetuto** (sovrasterzo e sottosterzo a centro curva lenta ripetono "coast locking"): va proposto una volta sola. Test nel Task 1.
4. **Errore API o chiave mancante:** lo spinner si chiude, compare l'errore e non si salva nessun commento. Verifica manuale nel Task 4.
5. **Nessuna analisi nella sessione, o l'ultima cancellata a finestra aperta:** il pulsante è disattivo e l'handler risponde con un motivo, senza crash. Guardia nel Task 3, verifica manuale nel Task 4.

---

### Task 1: Tabella dei rimedi e riconoscimento delle leve

**Files:**
- Create: `src/main/coach/driver-feel.ts`
- Modify: `src/shared/types.ts` (i tre tipi `Feel*` e `DriverFeel`, usati anche dal renderer)
- Test: `src/main/coach/driver-feel.selfcheck.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/shared/types.ts
  export type FeelSymptom = "under" | "over";
  export type FeelPhase = "entry" | "mid" | "exit";
  export type FeelSpeed = "slow" | "fast";
  export type DriverFeel = { symptom: FeelSymptom; phase: FeelPhase; speed: FeelSpeed };
  // src/main/coach/driver-feel.ts
  export type LeverId =
    | "engineBraking" | "brakeBias" | "diffPreload" | "diffCoast" | "diffPower"
    | "frontToe" | "rearToe" | "frontSpring" | "rearSpring" | "frontWing" | "rearWing"
    | "frontRideHeight" | "frontArb" | "rearArb" | "tc" | "frontLsRebound"
    | "frontCamber" | "rearCamber";
  // dir follows the Excel wording; toe is always expressed as toe-in ("Decrease front toe out" = frontToe "up").
  export type Remedy = { lever: LeverId; dir: "up" | "down"; text: string; drive?: "RWD" | "FWD" };
  export const REMEDIES: Record<FeelSymptom, Record<FeelPhase, Record<FeelSpeed, Remedy[]>>>;
  export const leverParam: (lever: LeverId, params: SetupParam[]) => SetupParam | null;
  ```

- [ ] **Step 1: Scrivi il self-check (fallisce)**

  `driver-feel.selfcheck.ts`, assert a livello di modulo (`node:assert/strict`):
  ```ts
  const counts = (s: FeelSymptom) => (["entry","mid","exit"] as const).flatMap((p) =>
    (["slow","fast"] as const).map((v) => REMEDIES[s][p][v].length));
  assert.deepEqual(counts("over"), [7, 9, 5, 5, 6, 7]);
  assert.deepEqual(counts("under"), [7, 10, 5, 5, 5, 7]);
  assert.deepEqual(REMEDIES.over.exit.slow[0], { lever: "tc", dir: "up", text: "Increase traction control level" });
  assert.equal(REMEDIES.over.exit.fast.at(-1)!.drive, "RWD");
  assert.equal(REMEDIES.under.exit.fast.at(-1)!.drive, "FWD");
  // no duplicated lever+dir inside a cell
  for (const s of ["over","under"] as const) for (const p of ["entry","mid","exit"] as const)
    for (const v of ["slow","fast"] as const) {
      const keys = REMEDIES[s][p][v].map((r) => `${r.lever}:${r.dir}`);
      assert.equal(new Set(keys).size, keys.length, `${s}/${p}/${v}`);
    }
  const P = (parameter: string, value = "1", category = "Suspension"): SetupParam => ({ category, parameter, value });
  // R3E real names (from saved setups)
  assert.equal(leverParam("rearWing", [P("Wing Angle", "22 deg")])?.value, "22 deg");
  assert.equal(leverParam("frontArb", [P("Anti Roll Bar Rear"), P("Anti Roll Bar Front", "45 N/mm")])?.value, "45 N/mm");
  assert.equal(leverParam("frontLsRebound", [P("Fast Rebound Front Left")]), null);
  assert.ok(leverParam("frontLsRebound", [P("Rebound Front Left", "5 click")]));
  assert.ok(leverParam("diffCoast", [P("Differential Coast", "39.2 %")]));
  // ACE
  assert.equal(leverParam("rearCamber", [P("Effective Camber RL")]), null);
  assert.ok(leverParam("rearCamber", [P("Camber RL", "-2.1 °")]));
  assert.ok(leverParam("brakeBias", [P("Front Brake Bias", "57.0 %")]));
  assert.ok(leverParam("tc", [P("TC1", "3 click", "Electronics")]));
  assert.ok(leverParam("diffCoast", [P("Coast Locking (0–1)", "0.3")]));
  // AMS2 (Vision): axle from the category, generic toe without axle ignored
  assert.ok(leverParam("frontArb", [P("Anti-Roll Bar", "4 N/mm", "Front")]));
  assert.equal(leverParam("rearArb", [P("Anti-Roll Bar", "4 N/mm", "Front")]), null);
  assert.equal(leverParam("frontToe", [P("Toe-In Angle", "-1.0 deg")]), null);
  assert.ok(leverParam("frontToe", [P("Toe-In Angle Front", "-1.0 deg")]));
  assert.ok(leverParam("diffCoast", [P("Coast Ramp", "45 deg", "Differential")]));
  ```

- [ ] **Step 2: Lancia e verifica che fallisca**

  Run: `npm run selfcheck`
  Expected: errore di compilazione, `driver-feel.js` non esiste.

- [ ] **Step 3: Implementa `REMEDIES` e `leverParam` in `driver-feel.ts`**

  `REMEDIES` è la trascrizione dell'Excel, nell'ordine delle righe. `text` è la frase Excel originale. Le righe ripetute nella stessa cella si scrivono una volta sola.

  | Cella | Rimedi (lever dir) |
  | --- | --- |
  | over entry slow | engineBraking down ("Increase engine braking reduction"), brakeBias up ("Increase front brake bias"), diffPreload up, diffCoast up, rearToe up, frontToe up ("Decrease front toe out"), frontSpring up |
  | over entry fast | rearWing up, frontWing down, frontRideHeight up, engineBraking down, brakeBias up, diffPreload up, frontSpring up, frontToe up, rearToe up |
  | over mid slow | frontArb up, rearArb down, diffPower up, diffCoast up, diffPreload up |
  | over mid fast | rearWing up, frontWing down, frontArb up, rearArb down, diffPower up |
  | over exit slow | tc up, frontLsRebound up, rearCamber down, rearSpring down, diffPower up, diffCoast up |
  | over exit fast | tc up, rearWing up, frontWing down, frontLsRebound up, diffPreload up, diffPower up, rearCamber down (drive RWD) |
  | under entry slow | engineBraking up ("Decrease engine braking reduction"), brakeBias down, diffPreload down, diffCoast down, rearToe down, frontToe down ("Increase front toe out"), frontSpring down |
  | under entry fast | rearWing down, frontWing up, frontRideHeight down, engineBraking up, brakeBias down, diffPreload down, diffCoast down, frontSpring down, frontToe down, rearToe down |
  | under mid slow | frontArb down, rearArb up, diffPower down, diffCoast down, diffPreload down |
  | under mid fast | rearWing down, frontWing up, frontArb down, rearArb up, diffPower down |
  | under exit slow | tc down, frontLsRebound down, rearCamber up, rearSpring up, diffPower down |
  | under exit fast | tc down, rearWing down, frontWing up, frontLsRebound down, diffPreload down, diffPower down, frontCamber down (drive FWD) |

  `engineBraking`: `dir` indica la quantità di freno motore, quindi "Increase engine braking **reduction**" = `down`. Camber: "Decrease camber" = meno negativa = `down` in termini di modulo.

  `leverParam` restituisce il primo parametro che soddisfa sia il nome sia l'asse:

  | Leva | Nome (regex sul `parameter`) | Asse |
  | --- | --- | --- |
  | engineBraking | `/engine brak/i` | — |
  | brakeBias | `/brake bias/i` | — |
  | diffPreload | `/preload/i` | — |
  | diffCoast | `/coast (lock\|ramp)\|differential coast/i` | — |
  | diffPower | `/power (lock\|ramp)\|differential power/i` | — |
  | front/rearToe | `/^toe/i` | sì |
  | front/rearSpring | `/^(springs?\|spring rate)\b/i` | sì |
  | frontWing | `/front wing\|splitter/i` | — |
  | rearWing | `/rear wing\|^wing angle$/i` | — |
  | frontRideHeight | `/^ride height/i` | sì (front) |
  | front/rearArb | `/anti[- ]?roll bar\|\barb\b/i` | sì |
  | tc | `/^tc\d*\b\|traction/i` sul `parameter`, oppure `/traction/i` sulla `category` | — |
  | frontLsRebound | `/^(slow )?rebound/i` | sì (front) |
  | front/rearCamber | `/^camber/i` | sì |

  Asse: anteriore = `/\bfront\b|\bF[LR]\b/i` sul `parameter`, oppure `category === "Front"`; posteriore = `/\brear\b|\bR[LR]\b/i`, oppure `category === "Rear"`.

- [ ] **Step 4: Lancia e verifica che passi**

  Run: `npm run selfcheck`
  Expected: exit 0, nessun assert fallito.

- [ ] **Step 5: Gate e commit (dopo conferma dell'utente)**

  Run il gate completo (Global Constraints). Poi, solo con il via dell'utente:
  `git add src/main/coach/driver-feel.ts src/main/coach/driver-feel.selfcheck.ts` e `git commit -F <msg>` con il titolo `feat(coach): tabella rimedi e leve per le sensazioni di guida`.

---

### Task 2: Scelta del rimedio e conteggio dalla telemetria

**Files:**
- Modify: `src/main/coach/driver-feel.ts`
- Test: `src/main/coach/driver-feel.selfcheck.ts`

**Interfaces:**
- Consumes: `REMEDIES`, `leverParam`, `Remedy`, `DriverFeel` (Task 1); `SetupLadder`, `blockedAtLimit`, `Move` da `./setup-ladder.js`; `SetupOverview` da `./setup-overview.js`; `GameSource`, `SetupParam`, `ZoneData` da `../../shared/types.js`.
- Produces:
  ```ts
  export type BaseFix = { label: string; reason: string };
  export type FeelAmount = "one click" | "direction only";
  export type FeelDecision =
    | { kind: "base"; remedy: Remedy; base: BaseFix; param: SetupParam | null }
    | { kind: "remedy"; remedy: Remedy; param: SetupParam | null; amount: FeelAmount; base: BaseFix | null }
    | { kind: "none"; unavailable: LeverId[] };
  export const pickRemedy: (input: {
    feel: DriverFeel;
    game: GameSource;
    params: SetupParam[] | null; // last setup segment; null = no setup loaded
    ladder: SetupLadder | null;
    overview: SetupOverview | null;
    fixedSetup: boolean;
    leaderboardMode: boolean;
    driveline: string | null; // AMS2 car table ("RWD"/"FWD"/"AWD"), null when unknown
  }) => FeelDecision;
  export type FeelTelemetry = { hits: number; corners: number } | "not measured" | "not available";
  export const feelTelemetry: (feel: DriverFeel, laps: { zones: ZoneData[] }[]) => FeelTelemetry;
  ```

- [ ] **Step 1: Aggiungi i casi al self-check (falliscono)**

  Costruisci `ladder`/`overview` minimi con cast (`as SetupLadder`) e solo i campi letti: `current`, `steps[{n,label,status,reason}]`, `areas[{n,label,status,reason}]`. Con `base(...)` si intendono quegli input di default, sovrascritti dal parametro: `game: "r3e"`, `params: null`, ladder/overview `null`, flag `false`, `driveline: null`. Restringi l'unione con `assert(d.kind === "remedy")` prima di leggere `amount`/`param`.
  ```ts
  const R3E = [P("Wing Angle","22 deg"), P("Anti Roll Bar Front","45 N/mm"), P("Anti Roll Bar Rear","19 N/mm"),
    P("Differential Power","72.8 %"), P("Brake Bias","54.50/45.50%"), P("Camber Rear Left","-2.2 deg")];
  // no setup: first remedy, direction only
  let d = pickRemedy(base({ feel: { symptom: "over", phase: "exit", speed: "slow" } }));
  assert.equal(d.kind, "remedy"); assert.equal(d.remedy.lever, "tc"); assert.equal(d.amount, "direction only"); assert.equal(d.param, null);
  // R3E click lever
  d = pickRemedy(base({ feel: { symptom: "over", phase: "mid", speed: "fast" }, game: "r3e", params: R3E }));
  assert.equal(d.remedy.lever, "rearWing"); assert.equal(d.amount, "one click"); assert.equal(d.param?.value, "22 deg");
  // R3E end of range: wing at max -> skipped; front wing absent -> front ARB
  d = pickRemedy(base({ feel: { symptom: "over", phase: "mid", speed: "fast" }, game: "r3e",
    params: R3E.map((p) => p.parameter === "Wing Angle" ? { ...p, limit: "max" as const } : p) }));
  assert.equal(d.remedy.lever, "frontArb");
  // percent lever
  d = pickRemedy(base({ feel: { symptom: "over", phase: "mid", speed: "slow" }, game: "r3e", params: [P("Differential Power","72.8 %")] }));
  assert.equal(d.remedy.lever, "diffPower"); assert.equal(d.amount, "direction only");
  // base correction on the same lever -> kind base (either direction)
  const ladder2 = ladder({ current: 2, steps: [{ n: 2, label: "brake balance", status: "fix", reason: "front locks 12 % → bias 1.0 point rearward" }] });
  d = pickRemedy(base({ feel: { symptom: "over", phase: "entry", speed: "slow" }, ladder: ladder2 }));
  assert.equal(d.kind, "base"); assert.equal(d.remedy.lever, "brakeBias"); assert.match(d.base.reason, /rearward/);
  // overview area judged ok -> its levers go last
  const ov = overview({ current: null, areas: [{ n: 6, label: "anti-roll bars", status: "ok", reason: "" }] });
  d = pickRemedy(base({ feel: { symptom: "over", phase: "mid", speed: "slow" }, game: "r3e", params: R3E, overview: ov }));
  assert.equal(d.remedy.lever, "diffPower");
  // remedy proposed while a base fix is pending on another lever -> carried as base
  const ladder5 = ladder({ current: 5, steps: [{ n: 5, label: "camber", status: "fix", reason: "front inner−outer +1 °C → more negative camber" }] });
  d = pickRemedy(base({ feel: { symptom: "over", phase: "mid", speed: "fast" }, game: "r3e", params: R3E, ladder: ladder5 }));
  assert.equal(d.kind, "remedy"); assert.equal(d.base?.label, "camber");
  // fixed setup: only brake bias -> none on exit
  d = pickRemedy(base({ feel: { symptom: "over", phase: "exit", speed: "slow" }, game: "r3e", params: R3E, fixedSetup: true }));
  assert.equal(d.kind, "none");
  // leaderboard drops camber; drive tag needs a known driveline
  const ACE = [P("Camber RL","-2.1 °"), P("Camber RR","-2.1 °")];
  d = pickRemedy(base({ feel: { symptom: "over", phase: "exit", speed: "fast" }, game: "ace", params: ACE }));
  assert.equal(d.kind, "none");
  d = pickRemedy(base({ feel: { symptom: "over", phase: "exit", speed: "fast" }, game: "ace", params: ACE, driveline: "RWD" }));
  assert.equal(d.remedy.lever, "rearCamber"); assert.equal(d.amount, "one click");
  d = pickRemedy(base({ feel: { symptom: "over", phase: "exit", speed: "fast" }, game: "ace", params: ACE, driveline: "RWD", leaderboardMode: true }));
  assert.equal(d.kind, "none");
  // AMS2: a lever whose Vision page is missing is not "absent"
  d = pickRemedy(base({ feel: { symptom: "over", phase: "exit", speed: "slow" }, game: "ams2", params: [P("Spring RL","25 N/mm")] }));
  assert.equal(d.remedy.lever, "tc"); // Engine/Electronics page not captured
  // telemetry
  const Z = (z: Partial<ZoneData>) => ({ zones: [z as ZoneData] });
  assert.deepEqual(feelTelemetry({ symptom: "over", phase: "entry", speed: "slow" }, [Z({ cornersEntry: 4, cornersEntryOver: 3 }), Z({ cornersEntry: 2, cornersEntryOver: 0 })]), { hits: 3, corners: 6 });
  assert.deepEqual(feelTelemetry({ symptom: "under", phase: "mid", speed: "fast" }, [Z({ cornersFast: 5, cornersFastUnder: 2 })]), { hits: 2, corners: 5 });
  assert.equal(feelTelemetry({ symptom: "under", phase: "exit", speed: "slow" }, [Z({ cornersExit: 4 })]), "not measured");
  assert.equal(feelTelemetry({ symptom: "over", phase: "entry", speed: "slow" }, [Z({})]), "not available");
  ```

- [ ] **Step 2: Lancia e verifica che fallisca**

  Run: `npm run selfcheck`
  Expected: errore di compilazione, `pickRemedy`/`feelTelemetry` non esportati.

- [ ] **Step 3: Implementa `pickRemedy` e `feelTelemetry`**

  `pickRemedy`, nell'ordine della spec (regole 1-6):
  1. **Trazione:** un rimedio con `drive` resta solo se `driveline === drive`.
  2. **Fixed Setup** (`fixedSetup`): resta solo `brakeBias`. **Leaderboard:** via `frontCamber`/`rearCamber`.
  3. **Presenza della leva:** con `params === null` non si scarta nulla. Altrimenti si scarta se `leverParam` dà `null`. Eccezione AMS2: si scarta solo se `params` contiene almeno un parametro della pagina Vision della leva (`AMS2_PAGES`):

     | Leve | Pagine |
     | --- | --- |
     | brakeBias | Brakes |
     | engineBraking, tc | Engine/Electronics |
     | diff* | Differential |
     | springs, frontLsRebound, camber, frontRideHeight | Suspension |
     | toe | Suspension, Front, Rear |
     | arb | Front, Rear, Suspension |
     | wings | Chassis, Front, Rear |
  4. **Fine scala, solo R3E:** `blockedAtLimit([moves], params)` con `R3E_MOVES`:

     | Leva | Parametri R3E |
     | --- | --- |
     | brakeBias | `Brake Bias`, direzione **invertita** (up = verso il posteriore) |
     | rearWing | `Wing Angle` |
     | frontArb | `Anti Roll Bar Front` |
     | rearArb | `Anti Roll Bar Rear` |
     | frontSpring | `Springs Front Left` + `Springs Front Right` |
     | rearSpring | `Springs Rear Left` + `Springs Rear Right` |
     | frontRideHeight | `Ride Height Front Left` + `Ride Height Front Right` |
     | frontLsRebound | `Rebound Front Left` + `Rebound Front Right` |
     | frontToe | `Toe In Front` |
     | rearToe | `Toe In Rear` |
     | rearCamber | `Camber Rear Left` + `Camber Rear Right`, direzione **invertita** (meno camber = valore grezzo più alto) |
     | frontCamber | `Camber Front Left` + `Camber Front Right`, direzione **invertita** |
     | diffPreload | `Differential Preload` |

     Le altre leve (diffPower, diffCoast, tc, engineBraking, frontWing) restano senza mosse: la direzione non è certa e non si controlla la fine scala.
  5. **Correzione di base:** se `ladder?.current != null`, è il passo `ladder.steps.find(s => s.n === ladder.current)`. Altrimenti, se `overview?.current != null`, è l'area corrente. `BaseFix = { label, reason }`.

     Leve della base: `STEP_LEVERS = {2:[brakeBias], 3:[engineBraking, diffCoast], 5:[frontCamber, rearCamber], 6:[diffPower, diffPreload]}` e `AREA_LEVERS = {1:[frontSpring, rearSpring], 2:[frontRideHeight], 5:[frontLsRebound], 6:[frontArb, rearArb], 7:[frontToe, rearToe], 8:[frontWing, rearWing]}`. Se un rimedio rimasto agisce su una leva della base, la decisione è `{ kind: "base", remedy, base, param }`.
  6. **Altrimenti:** ordinamento stabile che manda in fondo i rimedi la cui leva appartiene a un passo o a un'area con `status === "ok"`. Si prende il primo e si restituisce `kind: "remedy"`, con `base` = la correzione di base se esiste. `amount` vale `"direction only"` se `params === null`, oppure se la leva è in `[brakeBias, diffPower, diffCoast]`, oppure se `param.value` contiene `%`; altrimenti vale `"one click"`.
  7. **Nessun rimedio rimasto:** `{ kind: "none", unavailable: <leve della cella, senza ripetizioni> }`.

  `feelTelemetry` somma i campi sulle zone di tutti i giri:

  | Sintomo e fase | hits / corners |
  | --- | --- |
  | entry | `cornersEntryUnder`/`cornersEntryOver` su `cornersEntry` |
  | mid slow | `cornersSlowUnder`/`cornersSlowOver` su `cornersSlow` |
  | mid fast | `cornersFastUnder`/`cornersFastOver` su `cornersFast` |
  | exit, over | `cornersExitOver` su `cornersExit` |
  | exit, under | `"not measured"` |

  Se il denominatore è assente in tutte le zone, il risultato è `"not available"`.

- [ ] **Step 4: Lancia e verifica che passi**

  Run: `npm run selfcheck`
  Expected: exit 0.

- [ ] **Step 5: Gate e commit (dopo conferma dell'utente)**

  Titolo: `feat(coach): scelta del rimedio per le sensazioni di guida`.

---

### Task 3: Prompt, motore e salvataggio come commento

**Files:**
- Modify: `src/main/coach/prompt-builder.ts` (nuovi `driverFeelSystemPrompt`, `buildDriverFeelPrompt`)
- Modify: `src/main/coach/session-coach.ts` (metodo `driverFeel`; il salvataggio del commento estratto in un helper locale usato anche da `commentAnalysis`)
- Modify: `src/main/coach/prompt-builder.selfcheck.ts`
- Modify: `src/shared/locales/{de,en,es,fr,it}.json` (chiavi `feel.*` usate dal main)

**Interfaces:**
- Consumes: `pickRemedy`, `feelTelemetry`, `FeelDecision`, `FeelTelemetry`, `DriverFeel` (Task 1-2); `judgedLapsOfLastSegment` da `./setup-ladder.js`; `findAms2Car` da `../ams2/ams2-car-lookup.js`; `outputLanguageBlock`.
- Produces:
  ```ts
  // prompt-builder.ts
  export const driverFeelSystemPrompt: (lang: Language) => string; // body + outputLanguageBlock(lang, "comment")
  export const buildDriverFeelPrompt: (input: {
    feel: DriverFeel; decision: Exclude<FeelDecision, { kind: "none" }>;
    telemetry: FeelTelemetry; game: GameSource; setupLabel: string | null;
    carName?: string; trackName?: string;
  }) => string;
  // SessionCoachEngine
  driverFeel: (analysisId: number, game: GameSource, feel: DriverFeel,
    resolved?: { carName?: string; trackName?: string }) => Promise<SessionAnalysisRow | null>;
  ```
- Chiavi locale (testo italiano fissato qui; le altre quattro lingue tradotte con lo stesso significato):
  - `feel.symptom.under` "sottosterzo", `feel.symptom.over` "sovrasterzo";
  - `feel.phase.entry` "ingresso", `feel.phase.mid` "centro curva", `feel.phase.exit` "uscita";
  - `feel.speed.slow` "lente", `feel.speed.fast` "veloci";
  - `feel.comment` "Sensazione: {{symptom}} in {{phase}}, curve {{speed}}";
  - `feel.none` "Nessuna regolazione disponibile per questo sintomo nel setup caricato (assenti, a fine scala o non modificabili: {{levers}})";
  - `feel.lever.<LeverId>` per le 18 leve (es. `brakeBias` "ripartitore di frenata", `frontLsRebound` "estensione lenta anteriore", `engineBraking` "freno motore", `tc` "controllo di trazione");
  - `err.feelFailed` "Consulto non riuscito".

- [ ] **Step 1: Aggiungi gli assert al self-check dei prompt (falliscono)**

  In `prompt-builder.selfcheck.ts`, con una decisione `kind: "remedy"` (rearWing up, `"one click"`, param `Wing Angle = 22 deg`, base camber), telemetria `{hits: 3, corners: 8}` e una decisione `kind: "base"`:
  - il prompt contiene `Increase rear wing`, `Wing Angle = 22 deg`, `one click`, `3 of 8`;
  - con `"direction only"` il prompt **non** contiene `click`;
  - con `kind: "base"` il prompt contiene il `reason` della base e `Increase front brake bias`;
  - con telemetria `"not measured"` il prompt contiene `not measured`;
  - nessuno dei due prompt contiene `/ladder|step \d|overview|Frezza/i`;
  - `driverFeelSystemPrompt("it")` contiene il blocco Output language.

- [ ] **Step 2: Lancia e verifica che fallisca**

  Run: `npm run selfcheck`
  Expected: errore di compilazione sulle export mancanti.

- [ ] **Step 3: Implementa i due prompt**

  Il system prompt è in inglese, separato da `COMMENT_BODY`. Contenuto:
  - sei l'ingegnere di pista e rispondi al pilota che ha descritto una sensazione;
  - 2-4 frasi in tono radio, niente elenchi;
  - proponi **solo** la modifica data, senza aggiungerne altre;
  - cita i numeri forniti;
  - entità: "one click" → un click; "direction only" → solo la direzione, mai una cifra; con kind base usa la cifra del reason;
  - se la telemetria non conferma o non misura il sintomo, dillo, ma dai comunque il consiglio;
  - con kind base: se la direzione del rimedio e quella della base coincidono, dì che la correzione cura anche il sintomo; altrimenti dì che va fatta prima e che il sintomo va rivalutato dopo;
  - se c'è una base diversa dalla proposta, aggiungi una frase che la nomina come regolazione ancora da fare;
  - nomina il setup su cui si basa il consiglio;
  - niente parole tutte maiuscole tranne le sigle.

  Il prompt utente contiene le sezioni `## Driver report`, `## Proposal (decided — do not change)`, `## Telemetry`, `## Base correction still to do` (solo se presente), `## Setup`. Su AMS2, quando `param.parameter` contiene `Ramp`, aggiungi la riga: `On this car more locking means a lower ramp angle.`

- [ ] **Step 4: Implementa `driverFeel` in `session-coach.ts`**

  1. Legge la riga dell'analisi come `commentAnalysis`; se manca restituisce `null`.
  2. `loadSessionBundle(game, row.session_id)` e `computeSessionStats(...)` come in `commentAnalysis`.
  3. `params` = parametri del setup dell'ultimo giro (`setups.find(s => s.id === laps.at(-1)?.setup_id)?.setup.params ?? null`, come `session-stats.ts:344`).
  4. `driveline` = `findAms2Car(session.car)?.driveline ?? null` solo su AMS2, altrimenti `null`.
  5. Calcola `decision = pickRemedy(...)` con i flag di `ladderFlags(game, bundle.flags)`, poi `telemetry = feelTelemetry(feel, judgedLapsOfLastSegment(laps, { leaderboardMode }))`.
  6. `comment` = `tm("feel.comment", ...)`.
  7. Se `kind === "none"`: `response = tm("feel.none", { levers: unavailable.map(l => tm(\`feel.lever.${l}\`)).join(", ") })`, `cost = null`, nessuna chiamata.
  8. Altrimenti: `client.messages.create({ model, max_tokens: 1000, system: driverFeelSystemPrompt(getLanguage()), messages: [...] })`, costo con `options.prices.cost` e testo passato da `decodeAlertCodes`. In caso di errore: `console.error`, `onError` se credito o quota (come `commentAnalysis`), e restituisce `null`.
  9. Salva con l'helper estratto da `commentAnalysis` (aggiunta a `comments_json` + `UPDATE`) e restituisce la riga aggiornata.

- [ ] **Step 5: Lancia e verifica che passi**

  Run: `npm run typecheck && npm run selfcheck`
  Expected: exit 0, compresa la parità dei locale.

- [ ] **Step 6: Gate e commit (dopo conferma dell'utente)**

  Titolo: `feat(coach): consulto sensazioni di guida salvato come commento`.

---

### Task 4: IPC, store, modale e pulsante

**Files:**
- Modify: `src/main/main.ts` (handler `session:driverFeel` accanto a `session:commentAnalysis`)
- Modify: `src/preload/index.ts`, `src/shared/types.ts` (`ElectronAPI.sessionDriverFeel`)
- Modify: `src/renderer/store/sessionStore.ts` (azione `driverFeel`)
- Create: `src/renderer/components/DriverFeelModal.tsx`
- Modify: `src/renderer/components/AnalysisHeader.tsx`, `src/renderer/components/SessionPanel.tsx`
- Modify: `src/shared/locales/*.json` (chiavi UI)
- Modify: `src/main/CLAUDE.md` (voce `driver-feel.ts` in `coach/`), `src/renderer/CLAUDE.md` (modale e pulsante), `CLAUDE.md` (aggiungi `driver-feel` all'elenco dei self-check)

**Interfaces:**
- Consumes: `SessionCoachEngine.driverFeel` (Task 3); `DriverFeel`.
- Produces:
  ```ts
  // ElectronAPI
  sessionDriverFeel: (params: { id: number; game: GameSource; feel: DriverFeel }) =>
    Promise<{ ok: boolean; reason?: string; analysis?: SessionAnalysisRow }>;
  // sessionStore
  driverFeel: (feel: DriverFeel) => Promise<boolean>; // targets analyses.at(-1); true when saved
  ```
- Chiavi UI (italiano fissato):
  - `header.feel` "Sensazioni di guida";
  - `header.feelHint` "Descrivi cosa senti in macchina e ricevi una modifica di setup. Chiama l'API Claude.";
  - `header.feelNoAnalysis` "Esegui prima un'analisi: il consulto viene salvato come commento dell'ultima.";
  - `feel.title` "Sensazioni di guida";
  - `feel.symptomLabel` "Sintomo", `feel.phaseLabel` "Dove", `feel.speedLabel` "Tipo di curva";
  - `feel.ask` "Chiedi", `feel.cancel` "Annulla".

- [ ] **Step 1: Handler `session:driverFeel`**

  È uguale a `session:commentAnalysis` (chiave API, `updateCornerNames`, `resolveNames`), con due differenze:
  - valida `feel`: i tre campi devono appartenere ai rispettivi insiemi, altrimenti restituisce `{ ok: false, reason: tm("err.feelFailed") }`;
  - chiama `sessionCoach.driverFeel(id, game, feel, resolved)`; `null` → `{ ok: false, reason: tm("err.feelFailed") }`.

- [ ] **Step 2: Preload, tipo `ElectronAPI` e azione dello store**

  L'azione usa l'ultima analisi (`analyses.at(-1)`), sostituisce la riga aggiornata come fa `commentAnalysis` e, in caso di errore, imposta `error`.

- [ ] **Step 3: `DriverFeelModal.tsx`**

  - Props: `{ show: boolean; onClose: () => void }`.
  - Una `Modal` di react-bootstrap con tre gruppi di `Form.Check type="radio"` (con `name` distinti) e "Chiedi" disattivo finché manca una scelta.
  - Durante l'attesa: `Spinner` nel pulsante e controlli disattivati. Alla fine chiude se l'azione restituisce `true`; altrimenti resta aperta (l'errore passa già dallo store).
  - Le scelte si azzerano a ogni apertura.
  - Icone Bootstrap Icons, nessun colore fisso fuori dalle variabili di `global.css`.

- [ ] **Step 4: Pulsante in `AnalysisHeader` e collegamento in `SessionPanel`**

  - Il pulsante va subito dopo "Esegui analisi", `variant="secondary"`, icona `bi-chat-square-text`, con la prop `onDriverFeel`.
  - `disabled` quando `analyses.length === 0` oppure quando lo stesso flag che disattiva "Esegui analisi" è attivo.
  - `title` = `header.feelNoAnalysis` se non ci sono analisi, altrimenti `header.feelHint`, con lo stesso schema `aria-describedby` del pulsante analisi.
  - `SessionPanel` tiene `showFeel` e rende `DriverFeelModal`.

- [ ] **Step 5: Gate**

  Run: `npm run typecheck && npm run lint && npm run format && npm run format:check && npm run selfcheck && npm run fallow:check`
  Expected: tutti exit 0.

- [ ] **Step 6: Verifica manuale nell'app** (`npm run dev`, sessione storica con almeno un'analisi)

  - Senza analisi: il pulsante è disattivo e il tooltip lo spiega.
  - Sovrasterzo / uscita / lente: compare un commento "Sensazione: sovrasterzo in uscita, curve lente" con una sola modifica e i numeri della telemetria.
  - Senza chiave API: l'errore compare, la modale resta aperta e non si salva nessun commento.
  - Esporta PDF: il commento compare nella sezione commenti.

- [ ] **Step 7: Commit (dopo conferma dell'utente)**

  Titolo: `feat(ui): pulsante e finestra sensazioni di guida`.
