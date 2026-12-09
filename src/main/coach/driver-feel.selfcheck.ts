/** Self-check for the driver-feel remedy table and lever matching (assert-only). Run via `npm run selfcheck`. */
import assert from "node:assert/strict";
import {
  REMEDIES,
  feelTelemetry,
  leverParam,
  pickRemedy,
  type FeelDecision,
} from "./driver-feel.js";
import type { SetupLadder } from "./setup-ladder.js";
import type { SetupOverview } from "./setup-overview.js";
import type {
  DriverFeel,
  FeelSymptom,
  SetupParam,
  ZoneData,
} from "../../shared/types.js";

const PHASES = ["entry", "mid", "exit"] as const;
const SPEEDS = ["slow", "fast"] as const;
const counts = (s: FeelSymptom) =>
  PHASES.flatMap((p) => SPEEDS.map((v) => REMEDIES[s][p][v].length));
// Excel cells + anti-roll bars (entry: front, exit: rear), TC moved last on exit.
assert.deepEqual(counts("over"), [8, 10, 5, 5, 7, 8]);
assert.deepEqual(counts("under"), [8, 11, 5, 5, 6, 8]);
assert.deepEqual(REMEDIES.over.exit.slow.at(-1), {
  lever: "tc",
  dir: "up",
  text: "Increase traction control level",
});
assert.equal(REMEDIES.over.exit.slow[0].lever, "frontLsRebound");
assert.ok(REMEDIES.over.exit.fast.some((r) => r.drive === "RWD"));
assert.ok(REMEDIES.under.exit.fast.some((r) => r.drive === "FWD"));
const dirOf = (rs: { lever: string; dir: string }[], lever: string) =>
  rs.find((r) => r.lever === lever)?.dir;
// Power locking and preload follow the ladder's differential step (more locking
// = oversteer on the power), not the Excel's original exit/mid rows.
assert.equal(dirOf(REMEDIES.over.exit.slow, "diffPower"), "down");
assert.equal(dirOf(REMEDIES.over.exit.fast, "diffPower"), "down");
assert.equal(dirOf(REMEDIES.over.exit.fast, "diffPreload"), "down");
assert.equal(dirOf(REMEDIES.under.exit.slow, "diffPower"), "up");
assert.equal(dirOf(REMEDIES.under.exit.fast, "diffPower"), "up");
assert.equal(dirOf(REMEDIES.under.exit.fast, "diffPreload"), "up");
assert.equal(dirOf(REMEDIES.over.mid.slow, "diffPower"), "down");
assert.equal(dirOf(REMEDIES.over.mid.slow, "diffPreload"), "down");
assert.equal(dirOf(REMEDIES.over.mid.fast, "diffPower"), "down");
assert.equal(dirOf(REMEDIES.under.mid.slow, "diffPower"), "up");
assert.equal(dirOf(REMEDIES.under.mid.slow, "diffPreload"), "up");
assert.equal(dirOf(REMEDIES.under.mid.fast, "diffPower"), "up");
// coast locking keeps the Excel direction (lift-off oversteer -> more coast)
assert.equal(dirOf(REMEDIES.over.exit.slow, "diffCoast"), "up");
assert.equal(dirOf(REMEDIES.over.mid.slow, "diffCoast"), "up");
for (const v of SPEEDS) {
  assert.equal(dirOf(REMEDIES.over.entry[v], "frontArb"), "up");
  assert.equal(dirOf(REMEDIES.under.entry[v], "frontArb"), "down");
  assert.equal(dirOf(REMEDIES.over.exit[v], "rearArb"), "down");
  assert.equal(dirOf(REMEDIES.under.exit[v], "rearArb"), "up");
  assert.equal(REMEDIES.over.exit[v].at(-1)!.lever, "tc");
  assert.equal(REMEDIES.under.exit[v].at(-1)!.lever, "tc");
}
// No repeated lever+dir inside a cell (the Excel repeats "coast locking" mid-corner).
for (const s of ["over", "under"] as const)
  for (const p of PHASES)
    for (const v of SPEEDS) {
      const keys = REMEDIES[s][p][v].map((r) => `${r.lever}:${r.dir}`);
      assert.equal(new Set(keys).size, keys.length, `${s}/${p}/${v}`);
    }

const P = (
  parameter: string,
  value = "1",
  category = "Suspension",
): SetupParam => ({ category, parameter, value });
// R3E real names (from saved setups)
assert.equal(
  leverParam("rearWing", [P("Wing Angle", "22 deg")])?.value,
  "22 deg",
);
assert.equal(
  leverParam("frontArb", [
    P("Anti Roll Bar Rear"),
    P("Anti Roll Bar Front", "45 N/mm"),
  ])?.value,
  "45 N/mm",
);
assert.equal(
  leverParam("frontLsRebound", [P("Fast Rebound Front Left")]),
  null,
);
assert.ok(leverParam("frontLsRebound", [P("Rebound Front Left", "5 click")]));
assert.ok(leverParam("diffCoast", [P("Differential Coast", "39.2 %")]));
// ACE
assert.equal(leverParam("rearCamber", [P("Effective Camber RL")]), null);
assert.ok(leverParam("rearCamber", [P("Camber RL", "-2.1 °")]));
assert.ok(leverParam("brakeBias", [P("Front Brake Bias", "57.0 %")]));
assert.ok(leverParam("tc", [P("TC1", "3 click", "Electronics")]));
assert.ok(leverParam("diffCoast", [P("Coast Locking (0–1)", "0.3")]));
// AMS2 (Vision): axle from the category, a toe without axle is ignored
assert.ok(leverParam("frontArb", [P("Anti-Roll Bar", "4 N/mm", "Front")]));
assert.equal(
  leverParam("rearArb", [P("Anti-Roll Bar", "4 N/mm", "Front")]),
  null,
);
assert.equal(leverParam("frontToe", [P("Toe-In Angle", "-1.0 deg")]), null);
assert.ok(leverParam("frontToe", [P("Toe-In Angle Front", "-1.0 deg")]));
assert.ok(leverParam("diffCoast", [P("Coast Ramp", "45 deg", "Differential")]));

// --- pickRemedy ---
type Pick = Parameters<typeof pickRemedy>[0];
const ladder = (l: { current: number | null; steps: unknown[] }) =>
  l as unknown as SetupLadder;
const overview = (o: { current: number | null; areas: unknown[] }) =>
  o as unknown as SetupOverview;
const base = (o: Partial<Pick> & { feel: DriverFeel }): Pick => ({
  game: "r3e",
  params: null,
  ladder: null,
  overview: null,
  fixedSetup: false,
  leaderboardMode: false,
  driveline: null,
  ...o,
});
const R3E = [
  P("Wing Angle", "22 deg"),
  P("Anti Roll Bar Front", "45 N/mm"),
  P("Anti Roll Bar Rear", "19 N/mm"),
  P("Differential Power", "72.8 %"),
  P("Brake Bias", "54.50/45.50%"),
  P("Camber Rear Left", "-2.2 deg"),
];
const remedy = (d: FeelDecision) => {
  assert(d.kind === "remedy", `expected remedy, got ${d.kind}`);
  return d;
};
// no setup: first remedy, direction only
let d = remedy(
  pickRemedy(base({ feel: { symptom: "over", phase: "exit", speed: "slow" } })),
);
assert.equal(d.remedy.lever, "frontLsRebound");
assert.equal(d.amount, "direction only");
assert.equal(d.param, null);
// R3E click lever
d = remedy(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "mid", speed: "fast" },
      params: R3E,
    }),
  ),
);
assert.equal(d.remedy.lever, "rearWing");
assert.equal(d.amount, "one click");
assert.equal(d.param?.value, "22 deg");
// R3E end of range: wing at max -> skipped; no front wing -> front ARB
d = remedy(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "mid", speed: "fast" },
      params: R3E.map((p) =>
        p.parameter === "Wing Angle" ? { ...p, limit: "max" as const } : p,
      ),
    }),
  ),
);
assert.equal(d.remedy.lever, "frontArb");
// wing at its min does not block an increase
d = remedy(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "mid", speed: "fast" },
      params: R3E.map((p) =>
        p.parameter === "Wing Angle" ? { ...p, limit: "min" as const } : p,
      ),
    }),
  ),
);
assert.equal(d.remedy.lever, "rearWing");
// percent lever
d = remedy(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "mid", speed: "slow" },
      params: [P("Differential Power", "72.8 %")],
    }),
  ),
);
assert.equal(d.remedy.lever, "diffPower");
assert.equal(d.amount, "direction only");
// base correction on the same lever -> kind base
const ladder2 = ladder({
  current: 2,
  steps: [
    {
      n: 2,
      label: "brake balance",
      status: "fix",
      reason: "front locks 12 % → bias 1.0 point rearward",
    },
  ],
});
const b = pickRemedy(
  base({
    feel: { symptom: "over", phase: "entry", speed: "slow" },
    ladder: ladder2,
  }),
);
assert(b.kind === "base");
assert.equal(b.remedy.lever, "brakeBias");
assert.match(b.base.reason, /rearward/);
// overview area judged ok -> its levers go last
const ov = overview({
  current: null,
  areas: [{ n: 6, label: "anti-roll bars", status: "ok", reason: "" }],
});
d = remedy(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "mid", speed: "slow" },
      params: R3E,
      overview: ov,
    }),
  ),
);
assert.equal(d.remedy.lever, "diffPower");
// remedy while a base fix is pending on another lever -> carried as base
const ladder5 = ladder({
  current: 5,
  steps: [
    {
      n: 5,
      label: "camber",
      status: "fix",
      reason: "front inner−outer +1 °C → more negative camber",
    },
  ],
});
d = remedy(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "mid", speed: "fast" },
      params: R3E,
      ladder: ladder5,
    }),
  ),
);
assert.equal(d.base?.label, "camber");
// fixed setup: only brake bias -> none on exit
const none = pickRemedy(
  base({
    feel: { symptom: "over", phase: "exit", speed: "slow" },
    params: R3E,
    fixedSetup: true,
  }),
);
assert(none.kind === "none");
assert.ok(none.unavailable.includes("tc"));
// drive tag needs a known driveline; leaderboard drops camber
const ACE = [P("Camber RL", "-2.1 °"), P("Camber RR", "-2.1 °")];
const fast = { symptom: "over", phase: "exit", speed: "fast" } as const;
assert.equal(
  pickRemedy(base({ feel: fast, game: "ace", params: ACE })).kind,
  "none",
);
d = remedy(
  pickRemedy(base({ feel: fast, game: "ace", params: ACE, driveline: "RWD" })),
);
assert.equal(d.remedy.lever, "rearCamber");
assert.equal(d.amount, "one click");
assert.equal(
  pickRemedy(
    base({
      feel: fast,
      game: "ace",
      params: ACE,
      driveline: "RWD",
      leaderboardMode: true,
    }),
  ).kind,
  "none",
);
// AMS2: a lever whose Vision page was not captured is not "absent"
d = remedy(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "exit", speed: "slow" },
      game: "ams2",
      params: [P("Brake Bias", "55.0 / 45.0", "Brakes")],
    }),
  ),
);
assert.equal(d.remedy.lever, "frontLsRebound"); // Suspension page not captured
// ...but it is when the page is there without it: every page captured, no lever
assert.equal(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "exit", speed: "slow" },
      game: "ams2",
      params: [
        P("Engine Map", "1", "Engine/Electronics"),
        P("Spring FL", "46 N/mm"),
        P("Gear 1", "3.2", "Differential"),
        P("Anti-Roll Bar", "4 N/mm", "Front"),
      ],
    }),
  ).kind,
  "none",
);

// --- feelTelemetry ---
const Z = (z: Partial<ZoneData>) => ({ zones: [z as ZoneData] });
assert.deepEqual(
  feelTelemetry({ symptom: "over", phase: "entry", speed: "slow" }, [
    Z({ cornersEntry: 4, cornersEntryOver: 3 }),
    Z({ cornersEntry: 2, cornersEntryOver: 0 }),
  ]),
  { hits: 3, corners: 6 },
);
assert.deepEqual(
  feelTelemetry({ symptom: "under", phase: "mid", speed: "fast" }, [
    Z({ cornersFast: 5, cornersFastUnder: 2 }),
  ]),
  { hits: 2, corners: 5 },
);
assert.equal(
  feelTelemetry({ symptom: "under", phase: "exit", speed: "slow" }, [
    Z({ cornersExit: 4 }),
  ]),
  "not measured",
);
assert.equal(
  feelTelemetry({ symptom: "over", phase: "entry", speed: "slow" }, [Z({})]),
  "not available",
);

// Review fixes
// ACE names it "Front Ride Height" (Chassis page)
assert.ok(
  leverParam("frontRideHeight", [P("Front Ride Height", "62.0 mm", "Chassis")]),
);
// a coast-locking fix belongs to the differential step too: base rule fires
const ladder6 = ladder({
  current: 6,
  steps: [
    {
      n: 6,
      label: "differential",
      status: "fix",
      reason: "close the coast ramp",
    },
  ],
});
assert.equal(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "exit", speed: "slow" },
      params: [P("Differential Coast", "39.2 %")],
      ladder: ladder6,
    }),
  ).kind,
  "base",
);

// --- Deferred minors ---
// R3E per-wheel toe at the end of its range blocks the toe remedy
assert.equal(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "entry", speed: "slow" },
      params: [
        { ...P("Toe In Front Left", "0.2 deg"), limit: "max" },
        P("Toe In Front Right", "0.2 deg"),
      ],
    }),
  ).kind,
  "none",
);
// R3E splitter at its minimum blocks "Decrease front wing"
assert.equal(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "mid", speed: "fast" },
      params: [{ ...P("Splitter", "0 click"), limit: "min" }],
    }),
  ).kind,
  "none",
);
// the base correction carries its own numbers: no current value of another parameter
const b2 = pickRemedy(
  base({
    feel: { symptom: "over", phase: "entry", speed: "slow" },
    params: R3E,
    ladder: ladder2,
  }),
);
assert(b2.kind === "base");
assert.equal(b2.param, null);
// a step already passed (na before the current one) goes last
d = remedy(
  pickRemedy(
    base({
      feel: { symptom: "over", phase: "entry", speed: "slow" },
      ladder: ladder({
        current: 5,
        steps: [
          {
            n: 3,
            label: "engine braking",
            status: "na",
            reason: "no downshifts",
          },
          {
            n: 5,
            label: "camber",
            status: "fix",
            reason: "more negative camber",
          },
        ],
      }),
    }),
  ),
);
assert.equal(d.remedy.lever, "brakeBias");
