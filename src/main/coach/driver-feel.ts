/**
 * "Sensazioni di guida": the remedy table of `Guida assetto.xlsx` (sheets
 * Oversteer / Understeer) and the levers it names, matched on the English
 * parameter names the three setup importers produce. Pure.
 * Spec: docs/superpowers/specs/2026-12-08-sensazioni-guida-design.md
 */
import type {
  DriverFeel,
  FeelPhase,
  FeelSpeed,
  FeelSymptom,
  GameSource,
  SetupParam,
  ZoneData,
} from "../../shared/types.js";
import { blockedAtLimit, type Move, type SetupLadder } from "./setup-ladder.js";
import type { SetupOverview } from "./setup-overview.js";

export type LeverId =
  | "engineBraking"
  | "brakeBias"
  | "diffPreload"
  | "diffCoast"
  | "diffPower"
  | "frontToe"
  | "rearToe"
  | "frontSpring"
  | "rearSpring"
  | "frontWing"
  | "rearWing"
  | "frontRideHeight"
  | "frontArb"
  | "rearArb"
  | "tc"
  | "frontLsRebound"
  | "frontCamber"
  | "rearCamber";

// dir follows the Excel wording: engineBraking is the amount of engine braking
// ("Increase engine braking reduction" = down), camber its magnitude ("Decrease
// camber" = less negative = down), toe always toe-in ("Decrease front toe out" = up).
export type Remedy = {
  lever: LeverId;
  dir: "up" | "down";
  text: string;
  drive?: "RWD" | "FWD";
};

const r = (
  lever: LeverId,
  dir: Remedy["dir"],
  text: string,
  drive?: Remedy["drive"],
): Remedy => ({ lever, dir, text, ...(drive && { drive }) });

// Excel rows in order; a remedy repeated inside a cell is written once. Three
// deliberate changes (2026-12-09, Chris Haye's setup series, video 09/12 and his
// crib sheet, plus the ladder's differential step): power locking and preload on
// exit and mid-corner follow "more locking = oversteer on the power" (the Excel had
// them reversed); the anti-roll bars are added last on entry (front) and exit
// (rear); traction control moves to the end of the exit cells, after the setup.
export const REMEDIES: Record<
  FeelSymptom,
  Record<FeelPhase, Record<FeelSpeed, Remedy[]>>
> = {
  over: {
    entry: {
      slow: [
        r("engineBraking", "down", "Increase engine braking reduction"),
        r("brakeBias", "up", "Increase front brake bias"),
        r("diffPreload", "up", "Increase differential preload"),
        r("diffCoast", "up", "Increase differential coast locking"),
        r("rearToe", "up", "Increase rear toe in"),
        r("frontToe", "up", "Decrease front toe out"),
        r("frontSpring", "up", "Increase front spring stiffness"),
        r("frontArb", "up", "Increase front anti-roll bar"),
      ],
      fast: [
        r("rearWing", "up", "Increase rear wing"),
        r("frontWing", "down", "Decrease front wing"),
        r("frontRideHeight", "up", "Increase front ride height"),
        r("engineBraking", "down", "Increase engine braking reduction"),
        r("brakeBias", "up", "Increase front brake bias"),
        r("diffPreload", "up", "Increase differential preload"),
        r("frontSpring", "up", "Increase front spring stiffness"),
        r("frontToe", "up", "Decrease front toe out"),
        r("rearToe", "up", "Increase rear toe in"),
        r("frontArb", "up", "Increase front anti-roll bar"),
      ],
    },
    mid: {
      slow: [
        r("frontArb", "up", "Increase front anti-roll bar"),
        r("rearArb", "down", "Decrease rear anti-roll bar"),
        r("diffPower", "down", "Decrease differential power locking"),
        r("diffCoast", "up", "Increase differential coast locking"),
        r("diffPreload", "down", "Decrease differential preload"),
      ],
      fast: [
        r("rearWing", "up", "Increase rear wing"),
        r("frontWing", "down", "Decrease front wing"),
        r("frontArb", "up", "Increase front anti-roll bar"),
        r("rearArb", "down", "Decrease rear anti-roll bar"),
        r("diffPower", "down", "Decrease differential power locking"),
      ],
    },
    exit: {
      slow: [
        r("frontLsRebound", "up", "Increase front low-speed rebound"),
        r("rearCamber", "down", "Decrease rear camber"),
        r("rearSpring", "down", "Decrease rear spring rate"),
        r("diffPower", "down", "Decrease differential power locking"),
        r("diffCoast", "up", "Increase differential coast locking"),
        r("rearArb", "down", "Decrease rear anti-roll bar"),
        r("tc", "up", "Increase traction control level"),
      ],
      fast: [
        r("rearWing", "up", "Increase rear wing"),
        r("frontWing", "down", "Decrease front wing"),
        r("frontLsRebound", "up", "Increase front low-speed rebound"),
        r("diffPreload", "down", "Decrease differential preload"),
        r("diffPower", "down", "Decrease differential power locking"),
        r("rearCamber", "down", "Decrease rear camber (RWD)", "RWD"),
        r("rearArb", "down", "Decrease rear anti-roll bar"),
        r("tc", "up", "Increase traction control level"),
      ],
    },
  },
  under: {
    entry: {
      slow: [
        r("engineBraking", "up", "Decrease engine braking reduction"),
        r("brakeBias", "down", "Decrease front brake bias"),
        r("diffPreload", "down", "Decrease differential preload"),
        r("diffCoast", "down", "Decrease differential coast locking"),
        r("rearToe", "down", "Decrease rear toe in"),
        r("frontToe", "down", "Increase front toe out"),
        r("frontSpring", "down", "Decrease front spring stiffness"),
        r("frontArb", "down", "Decrease front anti-roll bar"),
      ],
      fast: [
        r("rearWing", "down", "Decrease rear wing"),
        r("frontWing", "up", "Increase front wing"),
        r("frontRideHeight", "down", "Decrease front ride height"),
        r("engineBraking", "up", "Decrease engine braking reduction"),
        r("brakeBias", "down", "Decrease front brake bias"),
        r("diffPreload", "down", "Decrease differential preload"),
        r("diffCoast", "down", "Decrease differential coast locking"),
        r("frontSpring", "down", "Decrease front spring stiffness"),
        r("frontToe", "down", "Increase front toe out"),
        r("rearToe", "down", "Decrease rear toe in"),
        r("frontArb", "down", "Decrease front anti-roll bar"),
      ],
    },
    mid: {
      slow: [
        r("frontArb", "down", "Decrease front anti-roll bar"),
        r("rearArb", "up", "Increase rear anti-roll bar"),
        r("diffPower", "up", "Increase differential power locking"),
        r("diffCoast", "down", "Decrease differential coast locking"),
        r("diffPreload", "up", "Increase differential preload"),
      ],
      fast: [
        r("rearWing", "down", "Decrease rear wing"),
        r("frontWing", "up", "Increase front wing"),
        r("frontArb", "down", "Decrease front anti-roll bar"),
        r("rearArb", "up", "Increase rear anti-roll bar"),
        r("diffPower", "up", "Increase differential power locking"),
      ],
    },
    exit: {
      slow: [
        r("frontLsRebound", "down", "Decrease front low-speed rebound"),
        r("rearCamber", "up", "Increase rear camber"),
        r("rearSpring", "up", "Increase rear spring rate"),
        r("diffPower", "up", "Increase differential power locking"),
        r("rearArb", "up", "Increase rear anti-roll bar"),
        r("tc", "down", "Decrease traction control level"),
      ],
      fast: [
        r("rearWing", "down", "Decrease rear wing"),
        r("frontWing", "up", "Increase front wing"),
        r("frontLsRebound", "down", "Decrease front low-speed rebound"),
        r("diffPreload", "up", "Increase differential preload"),
        r("diffPower", "up", "Increase differential power locking"),
        r("frontCamber", "down", "Decrease front camber (FWD)", "FWD"),
        r("rearArb", "up", "Increase rear anti-roll bar"),
        r("tc", "down", "Decrease traction control level"),
      ],
    },
  },
};

const FRONT = (p: SetupParam) =>
  /\bfront\b|\bF[LR]\b/i.test(p.parameter) || p.category === "Front";
const REAR = (p: SetupParam) =>
  /\brear\b|\bR[LR]\b/i.test(p.parameter) || p.category === "Rear";
const named =
  (re: RegExp, axle?: (p: SetupParam) => boolean) => (p: SetupParam) =>
    re.test(p.parameter) && (!axle || axle(p));

const TOE = /^toe/i;
const SPRING = /^(springs?|spring rate)\b/i;
const ARB = /anti[- ]?roll bar|\barb\b/i;
const CAMBER = /^camber/i; // not ACE "Effective Camber", which is derived

const MATCH: Record<LeverId, (p: SetupParam) => boolean> = {
  engineBraking: named(/engine brak/i),
  brakeBias: named(/brake bias/i),
  diffPreload: named(/preload/i),
  diffCoast: named(/coast (lock|ramp)|differential coast/i),
  diffPower: named(/power (lock|ramp)|differential power/i),
  frontToe: named(TOE, FRONT),
  rearToe: named(TOE, REAR),
  frontSpring: named(SPRING, FRONT),
  rearSpring: named(SPRING, REAR),
  frontWing: named(/front wing|splitter/i),
  rearWing: named(/rear wing|^wing angle$/i),
  frontRideHeight: named(/^(front )?ride height/i, FRONT), // ACE: "Front Ride Height"
  frontArb: named(ARB, FRONT),
  rearArb: named(ARB, REAR),
  tc: (p) =>
    /^tc\d*\b|traction/i.test(p.parameter) || /traction/i.test(p.category),
  frontLsRebound: named(/^(slow )?rebound/i, FRONT),
  frontCamber: named(CAMBER, FRONT),
  rearCamber: named(CAMBER, REAR),
};

/** The first parameter of the setup that is this lever, or null. */
export const leverParam = (
  lever: LeverId,
  params: SetupParam[],
): SetupParam | null => params.find(MATCH[lever]) ?? null;

export type BaseFix = { label: string; reason: string };
export type FeelAmount = "one click" | "direction only";
export type FeelDecision =
  | { kind: "base"; remedy: Remedy; base: BaseFix; param: SetupParam | null }
  | {
      kind: "remedy";
      remedy: Remedy;
      param: SetupParam | null;
      amount: FeelAmount;
      base: BaseFix | null;
    }
  | { kind: "none"; unavailable: LeverId[] };

// AMS2 Vision pages that may hold each lever: the screenshots can skip a page,
// so a lever counts as absent only when one of its pages was captured.
const AMS2_PAGES: Record<LeverId, string[]> = {
  brakeBias: ["Brakes"],
  engineBraking: ["Engine/Electronics"],
  tc: ["Engine/Electronics"],
  diffPreload: ["Differential"],
  diffCoast: ["Differential"],
  diffPower: ["Differential"],
  frontSpring: ["Suspension"],
  rearSpring: ["Suspension"],
  frontLsRebound: ["Suspension"],
  frontCamber: ["Suspension"],
  rearCamber: ["Suspension"],
  frontRideHeight: ["Suspension"],
  frontToe: ["Suspension", "Front", "Rear"],
  rearToe: ["Suspension", "Front", "Rear"],
  frontArb: ["Front", "Rear", "Suspension"],
  rearArb: ["Front", "Rear", "Suspension"],
  frontWing: ["Chassis", "Front", "Rear"],
  rearWing: ["Chassis", "Front", "Rear"],
};

// R3E parameters each lever moves, for the end-of-range check: alternatives
// (the car exports one of them), the parameters inside one moved together.
// Inverted: Brake Bias up = toward the rear; less camber = higher raw value.
// Diff power/coast, TC and engine braking have no certain direction: unchecked.
const R3E_MOVES: Partial<Record<LeverId, { alts: string[][]; invert?: true }>> =
  {
    brakeBias: { alts: [["Brake Bias"]], invert: true },
    rearWing: { alts: [["Wing Angle"]] },
    frontWing: { alts: [["Splitter"]] },
    frontArb: { alts: [["Anti Roll Bar Front"]] },
    rearArb: { alts: [["Anti Roll Bar Rear"]] },
    frontSpring: { alts: [["Springs Front Left", "Springs Front Right"]] },
    rearSpring: { alts: [["Springs Rear Left", "Springs Rear Right"]] },
    frontRideHeight: {
      alts: [["Ride Height Front Left", "Ride Height Front Right"]],
    },
    frontLsRebound: { alts: [["Rebound Front Left", "Rebound Front Right"]] },
    frontToe: {
      alts: [["Toe In Front"], ["Toe In Front Left", "Toe In Front Right"]],
    },
    rearToe: {
      alts: [["Toe In Rear"], ["Toe In Rear Left", "Toe In Rear Right"]],
    },
    rearCamber: {
      alts: [["Camber Rear Left", "Camber Rear Right"]],
      invert: true,
    },
    frontCamber: {
      alts: [["Camber Front Left", "Camber Front Right"]],
      invert: true,
    },
    diffPreload: { alts: [["Differential Preload"]] },
  };

// Levers owned by each ladder step / overview area.
const STEP_LEVERS: Record<number, LeverId[]> = {
  2: ["brakeBias"],
  3: ["engineBraking", "diffCoast"],
  5: ["frontCamber", "rearCamber"],
  6: ["diffPower", "diffPreload", "diffCoast"], // step 6 may ask to close the coast ramp
};
const AREA_LEVERS: Record<number, LeverId[]> = {
  1: ["frontSpring", "rearSpring"],
  2: ["frontRideHeight"],
  5: ["frontLsRebound"],
  6: ["frontArb", "rearArb"],
  7: ["frontToe", "rearToe"],
  8: ["frontWing", "rearWing"],
};
const PERCENT_LEVERS: LeverId[] = ["brakeBias", "diffPower", "diffCoast"];
const CAMBER_LEVERS: LeverId[] = ["frontCamber", "rearCamber"];

const blockedOnR3e = (rem: Remedy, params: SetupParam[]): boolean => {
  const m = R3E_MOVES[rem.lever];
  if (!m) return false;
  const up = (rem.dir === "up") !== Boolean(m.invert);
  const alts: Move[][] = m.alts.map((alt) =>
    alt.map((param) => ({ param, dir: up ? "up" : "down" })),
  );
  return blockedAtLimit(alts, params);
};

/** The one change of the consult, decided in TS (spec, "Regola di priorità"). */
export const pickRemedy = (input: {
  feel: DriverFeel;
  game: GameSource;
  params: SetupParam[] | null; // last setup segment; null = no setup loaded
  ladder: SetupLadder | null;
  overview: SetupOverview | null;
  fixedSetup: boolean;
  leaderboardMode: boolean;
  driveline: string | null; // AMS2 car table, null when unknown
}): FeelDecision => {
  const { feel, game, params, ladder, overview } = input;
  const cell = REMEDIES[feel.symptom][feel.phase][feel.speed];
  const absent = (rem: Remedy): boolean =>
    !!params &&
    !leverParam(rem.lever, params) &&
    (game !== "ams2" ||
      params.some((p) => AMS2_PAGES[rem.lever].includes(p.category)));
  const left = cell.filter(
    (rem) =>
      (!rem.drive || rem.drive === input.driveline) &&
      (!input.fixedSetup || rem.lever === "brakeBias") &&
      !(input.leaderboardMode && CAMBER_LEVERS.includes(rem.lever)) &&
      !absent(rem) &&
      !(game === "r3e" && params && blockedOnR3e(rem, params)),
  );
  const paramOf = (rem: Remedy) =>
    params ? leverParam(rem.lever, params) : null;

  // The base correction: the ladder's current step, else the overview's current area.
  const step =
    ladder?.current != null
      ? ladder.steps.find((s) => s.n === ladder.current)
      : undefined;
  const area =
    !step && overview?.current != null
      ? overview.areas.find((a) => a.n === overview.current)
      : undefined;
  const cur = step ?? area;
  const base: BaseFix | null = cur
    ? { label: cur.label, reason: cur.reason }
    : null;
  const baseLevers = step
    ? (STEP_LEVERS[step.n] ?? [])
    : area
      ? (AREA_LEVERS[area.n] ?? [])
      : [];

  // Same lever as the base correction: the base wins, whichever way the remedy goes.
  const onBase = left.find((rem) => baseLevers.includes(rem.lever));
  if (onBase && base)
    return { kind: "base", remedy: onBase, base, param: null }; // the reason carries its own figures

  // Levers already judged ok go last (stable sort keeps the Excel order)...
  // ...and so do the levers of a step or area already passed (na before the current one).
  const settled = (
    x: { n: number; status: string },
    current: number | null | undefined,
  ) =>
    x.status === "ok" ||
    (x.status === "na" && current != null && x.n < current);
  const okLevers = [
    ...(ladder?.steps ?? [])
      .filter((s) => settled(s, ladder?.current))
      .flatMap((s) => STEP_LEVERS[s.n] ?? []),
    ...(overview?.areas ?? [])
      .filter((a) => settled(a, overview?.current))
      .flatMap((a) => AREA_LEVERS[a.n] ?? []),
  ];
  const pick = left.toSorted(
    (a, b) =>
      Number(okLevers.includes(a.lever)) - Number(okLevers.includes(b.lever)),
  )[0];
  if (!pick)
    return {
      kind: "none",
      unavailable: [...new Set(cell.map((rem) => rem.lever))],
    };
  const param = paramOf(pick);
  const amount: FeelAmount =
    !params || PERCENT_LEVERS.includes(pick.lever) || param?.value.includes("%")
      ? "direction only"
      : "one click";
  return { kind: "remedy", remedy: pick, param, amount, base };
};

export type FeelTelemetry =
  { hits: number; corners: number } | "not measured" | "not available";

type CornerField = Extract<keyof ZoneData, `corners${string}`>;

/** How many corners of the judged laps show the reported symptom (ladder-counters). */
export const feelTelemetry = (
  feel: DriverFeel,
  laps: { zones: ZoneData[] }[],
): FeelTelemetry => {
  const U = feel.symptom === "under" ? "Under" : "Over";
  const of: [CornerField, CornerField] | null =
    feel.phase === "entry"
      ? ["cornersEntry", `cornersEntry${U}`]
      : feel.phase === "mid"
        ? feel.speed === "slow"
          ? ["cornersSlow", `cornersSlow${U}`]
          : ["cornersFast", `cornersFast${U}`]
        : feel.symptom === "over"
          ? ["cornersExit", "cornersExitOver"]
          : null; // there is no exit-understeer counter
  if (!of) return "not measured";
  const zones = laps.flatMap((l) => l.zones);
  if (!zones.some((z) => z[of[0]] != null)) return "not available";
  const sum = (k: CornerField) =>
    zones.reduce((acc, z) => acc + (z[k] ?? 0), 0);
  return { hits: sum(of[1]), corners: sum(of[0]) };
};
