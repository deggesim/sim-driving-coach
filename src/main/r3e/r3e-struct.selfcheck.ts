import assert from "node:assert/strict";
import { quartetOrUndefined, splitSectors } from "./r3e-struct.js";

// -1 = N/A on any wheel drops the whole quartet: never a fake [0,0,0,0].
assert.equal(quartetOrUndefined([180, 181, -1, 179]), undefined);
assert.equal(quartetOrUndefined([-1, -1, -1, -1]), undefined);
assert.deepEqual(
  quartetOrUndefined([180, 181, 175, 179]),
  [180, 181, 175, 179],
);

// A real valid lap from the DB (R3E, 2026-12-08): cumulative 25.82 / 68.97 / 101.01.
const [s1, s2, s3] = splitSectors([25.82, 68.97, 101.01]);
assert.equal(s1, 25.82);
assert.ok(Math.abs(s2 - 43.15) < 1e-9);
assert.ok(Math.abs(s3 - 32.04) < 1e-9);
assert.ok(Math.abs(s1 + s2 + s3 - 101.01) < 1e-9);

// An invalid lap: the last sector is N/A and stays so.
assert.deepEqual(splitSectors([23.16, 62.41, -1]).at(-1), -1);
// A missing earlier split makes the next one N/A, never a cumulative time.
assert.deepEqual(splitSectors([-1, 62.41, 95.75]), [-1, -1, 95.75 - 62.41]);
assert.deepEqual(splitSectors([-1, -1, -1]), [-1, -1, -1]);
