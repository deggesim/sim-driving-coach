/**
 * R3EReader - Opens R3E shared memory ($R3E) and polls at 16ms.
 *
 * Events:
 *   connected()                 - R3E shared memory found
 *   disconnected()              - R3E shared memory lost
 *   frame(data: R3EFrame)       - Every 16ms poll
 *   lapComplete(lapData)        - Lap boundary detected
 *   sectorComplete(n, time)     - Sector boundary detected
 *
 * Auto-enters mock mode on non-Windows or when { mock: true }.
 */

import { EventEmitter } from "events";
import { createRequire } from "module";
import {
  STRUCT_SIZE_KNOWN,
  SHM_NAME,
  VERSION_MAJOR,
  readInt32,
  readFloat,
  readDouble,
  readFloatArray,
  readDoubleArray,
  readString,
} from "./r3e-struct.js";
import {
  POLL_INTERVAL_MS,
  RECONNECT_INTERVAL_MS,
} from "../../shared/alert-types.js";
import type { R3EFrame, CompactFrame } from "../../shared/types.js";
import { formatTyreWindow, logChannels } from "../channel-log.js";
import { leftRightToInnerOuter, surfaceTemps } from "../tyre-temps.js";

const _require = createRequire(import.meta.url);

type R3EReaderOptions = {
  mock?: boolean;
};

// Windows kernel32 types (loaded dynamically via koffi)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NativePointer = any; // koffi opaque pointer

type Kernel32 = {
  OpenFileMappingA: (
    access: number,
    inherit: number,
    name: string,
  ) => NativePointer;
  MapViewOfFile: (
    handle: NativePointer,
    access: number,
    offsetHigh: number,
    offsetLow: number,
    bytes: number,
  ) => NativePointer;
  UnmapViewOfFile: (addr: NativePointer) => boolean;
  CloseHandle: (handle: NativePointer) => boolean;
};

const FILE_MAP_READ = 0x0004;

export type R3EReader = {
  start: () => void;
  stop: () => void;
  on: EventEmitter["on"];
};

/**
 * Setup-relevant channels the lap recorder needs but the UI does not. Kept out
 * of R3EFrame, which is pushed to the renderer at 62 Hz and written to the
 * telemetry file verbatim, and split off again in poll(). The keys match
 * CompactFrame's so the whole object spreads straight into it.
 */
type FrameExt = {
  gLat: number;
  gLon: number;
  tp: number[];
  sr: number[];
  sus: number[];
  tt: number[];
} & Pick<CompactFrame, "tti" | "ttc" | "tto" | "ttcold" | "rh" | "wl" | "fuel">;

type ParsedFrame = R3EFrame & { ext: FrameExt };

export const createR3EReader = (options: R3EReaderOptions = {}): R3EReader => {
  const emitter = new EventEmitter();
  const isMock = options.mock ?? process.platform !== "win32";

  let connected = false;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let shmProbeCounter = 0;
  const SHM_PROBE_INTERVAL = 62; // ~1s at 16ms poll
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let koffi: any = null;
  let kernel32: Kernel32 | null = null;
  let mapHandle: NativePointer | null = null;
  let viewPtr: NativePointer | null = null;
  let stopped = false;

  const isNullPtr = (ptr: NativePointer): boolean => {
    if (ptr === null || ptr === undefined) return true;
    try {
      return koffi.address(ptr) === 0n;
    } catch {
      return false;
    }
  };

  let firstPoll = true; // log version on first successful poll
  let lastCompletedLaps = -1;
  let lastTrackSector = -1;
  let lapFrames: CompactFrame[] = [];
  let pitFrames: CompactFrame[] = [];
  let currentCar = "";
  let currentTrack = "";
  let currentLayout = "";
  let currentLayoutLength = 0;
  let tyreWindowLogged = false; // one compound line per reader start
  let lastBiasLogged = -1; // brake-bias check, one line per change (-1 = none yet; NaN would never compare true)

  const cleanup = (): void => {
    if (kernel32 && viewPtr) kernel32.UnmapViewOfFile(viewPtr);
    if (kernel32 && mapHandle) kernel32.CloseHandle(mapHandle);
    viewPtr = null;
    mapHandle = null;
    if (connected) {
      connected = false;
      emitter.emit("disconnected");
    }
  };

  const scheduleReconnect = (): void => {
    if (stopped) return;
    reconnectTimer = setTimeout(() => tryConnect(), RECONNECT_INTERVAL_MS);
  };

  const parseFrame = (buf: Buffer): ParsedFrame => {
    const carSpeed = readFloat(buf, "CarSpeed") * 3.6; // m/s → km/h
    const engineRpm = readFloat(buf, "EngineRps") * (60 / (2 * Math.PI)); // rad/s → RPM

    // BrakeTemp: TireData<BrakeTempInformation> - current temp is first field of each entry
    const brakeTempFL = readFloat(buf, "BrakeTemp_FL_Current");
    const brakeTempFR = readFloat(buf, "BrakeTemp_FR_Current");
    const brakeTempRL = readFloat(buf, "BrakeTemp_RL_Current");
    const brakeTempRR = readFloat(buf, "BrakeTemp_RR_Current");

    // TireTemp: TireData<TireTempInformation> - center tread temp (Left=0, Center=1, Right=2)
    const tireTempFL = readFloat(buf, "TireTemp_FL_Center");
    const tireTempFR = readFloat(buf, "TireTemp_FR_Center");
    const tireTempRL = readFloat(buf, "TireTemp_RL_Center");
    const tireTempRR = readFloat(buf, "TireTemp_RR_Center");

    // Surface temps: "left"/"right" are assumed to be the sensor's physical side
    // of the car, so inner/outer follow the wheel side. Orientation not yet
    // confirmed on a live sim (check on a long corner).
    const wheels = ["FL", "FR", "RL", "RR"] as const;
    const surface = (side: "Left" | "Center" | "Right"): number[] =>
      wheels.map((w) => readFloat(buf, `TireTemp_${w}_${side}`));
    const [innerTemps, outerTemps] = leftRightToInnerOuter(
      surface("Left"),
      surface("Right"),
    );

    // The game's own "cold" threshold per wheel (r3e.h tire_temp.cold_temp); a
    // quartet with any value <= 0 is N/A and left out.
    const coldTemps = wheels.map((w) => readFloat(buf, `TireTemp_${w}_Cold`));

    // TirePressure is kPa with -1 = N/A (r3e.h). Converted to PSI so the `tp`
    // channel carries one unit for all three games; a quartet with any -1 is
    // dropped whole rather than printed as a fake 0 PSI downstream.
    const rawPressure = readFloatArray(buf, "TirePressure", 4);
    const tirePressure = rawPressure.some((v) => v < 0)
      ? [0, 0, 0, 0]
      : rawPressure.map((v) => v * 0.145038);

    // Suspension deflection is metres, same scale as ACE suspensionTravel.
    const suspDeflection = readDoubleArray(
      buf,
      "Player_SuspensionDeflection",
      4,
    );

    // Player_RideHeight is assumed to be metres (r3e.h gives no unit); to be
    // checked live. TireLoad is N. A quartet with any value < 0 (-1 = N/A) is
    // omitted whole, never shown as a fake zero.
    const quartetOrUndefined = (q: number[]): number[] | undefined =>
      q.some((v) => v < 0) ? undefined : q;
    const rideHeight = quartetOrUndefined(
      readDoubleArray(buf, "Player_RideHeight", 4),
    );
    const wheelLoad = quartetOrUndefined(readFloatArray(buf, "TireLoad", 4));
    const fuelLeft = readFloat(buf, "FuelLeft");

    const rawTyreTemp = [tireTempFL, tireTempFR, tireTempRL, tireTempRR];
    const tyreTemp = rawTyreTemp.some((v) => v < 0)
      ? [0, 0, 0, 0] // -1 = no sensor, same convention as brake temps
      : rawTyreTemp;

    // local_g_force is already in g; local axes are +X=left, +Y=up, +Z=back,
    // so X is lateral and Z longitudinal. Zones keep max|.|, so sign is moot.
    const gLat = readDouble(buf, "Player_LocalGforce_X");
    const gLon = readDouble(buf, "Player_LocalGforce_Z");

    // ponytail: R3E has no native slip-ratio channel - derived from wheel speed
    // vs car speed (both m/s per r3e.h). Zeroed below 5 m/s, where the ratio is
    // meaningless. No upgrade path: the SHM exposes nothing better.
    // TireSpeed is negative when rolling forward (live, Monza 2026-10-27:
    // w - v gave -2.01 cruising), hence -w.
    const carSpeedMps = carSpeed / 3.6;
    const slipRatio =
      carSpeedMps > 5
        ? readFloatArray(buf, "TireSpeed", 4).map(
            (w) => (-w - carSpeedMps) / carSpeedMps,
          )
        : [0, 0, 0, 0];

    // AidSettings: value 5 means aid is currently active
    const absActive = readInt32(buf, "AidSettings_Abs") === 5 ? 1 : 0;
    const tcActive = readInt32(buf, "AidSettings_Tc") === 5 ? 1 : 0;

    // Aid presets set in garage: scale 1 (max invasive) → 6 (min/off); 0 = not yet populated by sim
    const tcSetting = readInt32(buf, "TractionControlSetting");
    const absSetting = readInt32(buf, "AbsSetting");

    return {
      versionMajor: readInt32(buf, "VersionMajor"),
      versionMinor: readInt32(buf, "VersionMinor"),
      gamePaused: readInt32(buf, "GamePaused") !== 0,
      gameInMenus: readInt32(buf, "GameInMenus") !== 0,
      gameInReplay: readInt32(buf, "GameInReplay") !== 0,

      trackId: readInt32(buf, "TrackId"),
      layoutId: readInt32(buf, "LayoutId"),
      trackName: readString(buf, "TrackName", 64),
      layoutName: readString(buf, "LayoutName", 64),
      layoutLength: readFloat(buf, "LayoutLength"),
      sessionType: readInt32(buf, "SessionType"),
      sessionPhase: readInt32(buf, "SessionPhase"),

      completedLaps: readInt32(buf, "CompletedLaps"),
      currentLapValid: readInt32(buf, "CurrentLapValid") !== 0,
      trackSector: readInt32(buf, "TrackSector"),
      lapDistance: readFloat(buf, "LapDistance"),
      lapDistanceFraction: readFloat(buf, "LapDistanceFraction"),

      lapTimeBestSelf: readFloat(buf, "LapTimeBestSelf"),
      sectorTimesBestSelf: readFloatArray(buf, "SectorTimesBestSelf", 3),
      lapTimePreviousSelf: readFloat(buf, "LapTimePreviousSelf"),
      lapTimeCurrentSelf: readFloat(buf, "LapTimeCurrentSelf"),
      sectorTimesCurrentSelf: readFloatArray(buf, "SectorTimesCurrentSelf", 3),

      carModelId: readInt32(buf, "VehicleInfo_ModelId"),
      carName: readString(buf, "VehicleInfo_Name", 64),
      carSpeed,
      gear: readInt32(buf, "Gear"),
      engineRpm,

      throttle: readFloat(buf, "ThrottleRaw"),
      brake: readFloat(buf, "Brake"),
      steerInput: readFloat(buf, "SteerInputRaw"),

      absActive,
      tcActive,
      tcSetting,
      absSetting,

      brakeTempFL,
      brakeTempFR,
      brakeTempRL,
      brakeTempRR,

      tireTempFL,
      tireTempFR,
      tireTempRL,
      tireTempRR,

      fuelLeft,
      fuelCapacity: readFloat(buf, "FuelCapacity"),
      fuelPerLap: readFloat(buf, "FuelPerLap"),

      posX: readDouble(buf, "Player_Pos_X"),
      posY: readDouble(buf, "Player_Pos_Y"),
      posZ: readDouble(buf, "Player_Pos_Z"),

      inPitlane: readInt32(buf, "InPitlane") !== 0,
      flagsCheckered: readInt32(buf, "Flags_Checkered") !== 0,

      ext: {
        gLat,
        gLon,
        tp: tirePressure,
        sr: slipRatio,
        sus: suspDeflection,
        ...(rideHeight && { rh: rideHeight }),
        ...(wheelLoad && { wl: wheelLoad }),
        ...(fuelLeft >= 0 && { fuel: fuelLeft }),
        tt: tyreTemp,
        ...surfaceTemps(innerTemps, surface("Center"), outerTemps),
        ...(coldTemps.every((v) => v > 0) && { ttcold: coldTemps }),
      },
    };
  };

  const detectBoundaries = (frame: R3EFrame, ext: FrameExt): void => {
    if (frame.carModelId > 0) currentCar = String(frame.carModelId);
    if (frame.trackId > 0) currentTrack = String(frame.trackId);
    if (frame.layoutId > 0) currentLayout = String(frame.layoutId);
    if (frame.layoutLength > 0) currentLayoutLength = frame.layoutLength;

    // Pit-lane frames stay out of the lap but feed the load fit (moving only:
    // a car parked in the box would pile them up).
    const pit = frame.inPitlane;
    if (
      !frame.gamePaused &&
      !frame.gameInMenus &&
      (!pit || frame.carSpeed > 1)
    ) {
      (pit ? pitFrames : lapFrames).push({
        d: frame.lapDistance,
        spd: frame.carSpeed,
        thr: frame.throttle,
        brk: frame.brake,
        str: frame.steerInput,
        gear: frame.gear,
        abs: frame.absActive,
        tc: frame.tcActive,
        tcs: frame.tcSetting,
        abss: frame.absSetting,
        bt: [
          frame.brakeTempFL,
          frame.brakeTempFR,
          frame.brakeTempRL,
          frame.brakeTempRR,
        ],
        ts: Date.now(),
        rpm: frame.engineRpm,
        ...ext,
        wx: frame.posX,
        wy: frame.posY,
        wz: frame.posZ,
      });
      if (!pit) logChannels("R3E", lapFrames.at(-1));
    }

    // Sector boundary
    if (frame.trackSector !== lastTrackSector && lastTrackSector >= 0) {
      const sectorTimes = frame.sectorTimesCurrentSelf;
      const completedSector = lastTrackSector;
      if (sectorTimes[completedSector] > 0) {
        emitter.emit(
          "sectorComplete",
          completedSector,
          sectorTimes[completedSector],
        );
      }
    }
    lastTrackSector = frame.trackSector;

    // Lap boundary
    if (frame.completedLaps !== lastCompletedLaps && lastCompletedLaps !== -1) {
      console.log(
        `[R3EReader] completedLaps changed: ${lastCompletedLaps} -> ${frame.completedLaps}`,
      );
    }
    if (frame.completedLaps > lastCompletedLaps && lastCompletedLaps >= 0) {
      console.log(
        `[R3EReader] lapComplete - lap=${frame.completedLaps} lapTime=${frame.lapTimePreviousSelf.toFixed(3)}s ` +
          `valid=${frame.currentLapValid} car="${currentCar}" track="${currentTrack}" layout="${currentLayout}" ` +
          `layoutLength=${currentLayoutLength} frames=${lapFrames.length}`,
      );
      const lapData = {
        lapNumber: frame.completedLaps,
        lapTime: frame.lapTimePreviousSelf,
        sectorTimes: [...frame.sectorTimesCurrentSelf],
        frames: [...lapFrames],
        pitFrames,
        car: currentCar,
        track: currentTrack,
        layout: currentLayout,
        layoutLength: currentLayoutLength,
        valid:
          frame.currentLapValid &&
          frame.sectorTimesCurrentSelf.every((s) => s > 0),
      };
      lapFrames = [];
      pitFrames = [];
      emitter.emit("lapComplete", lapData);
    }
    lastCompletedLaps = frame.completedLaps;
  };

  const poll = (): void => {
    if (stopped || !viewPtr) return;

    // Periodically verify the named SHM object still exists.
    // We must unmap viewPtr BEFORE closing mapHandle: MapViewOfFile holds an
    // internal reference to the mapping object, so the named SHM survives R3E's
    // exit as long as viewPtr is alive. Only after unmapping does the object
    // disappear and OpenFileMappingA return NULL.
    if (++shmProbeCounter >= SHM_PROBE_INTERVAL) {
      shmProbeCounter = 0;
      if (viewPtr) {
        kernel32!.UnmapViewOfFile(viewPtr);
        viewPtr = null;
      }
      if (mapHandle) {
        kernel32!.CloseHandle(mapHandle);
        mapHandle = null;
      }

      const probe = kernel32!.OpenFileMappingA(FILE_MAP_READ, 0, SHM_NAME);
      if (isNullPtr(probe)) {
        cleanup();
        scheduleReconnect();
        return;
      }
      mapHandle = probe;
      const newView = kernel32!.MapViewOfFile(
        mapHandle,
        FILE_MAP_READ,
        0,
        0,
        0,
      );
      if (isNullPtr(newView)) {
        kernel32!.CloseHandle(mapHandle);
        mapHandle = null;
        cleanup();
        scheduleReconnect();
        return;
      }
      viewPtr = newView;
    }

    try {
      const raw: Uint8Array = koffi.decode(
        viewPtr,
        koffi.array("uint8_t", STRUCT_SIZE_KNOWN),
      );
      const buf: Buffer = Buffer.from(
        raw.buffer,
        raw.byteOffset,
        raw.byteLength,
      );

      const versionMajor = readInt32(buf, "VersionMajor");
      const versionMinor = readInt32(buf, "VersionMinor");
      if (firstPoll || versionMajor !== VERSION_MAJOR) {
        console.log(
          `[R3EReader] poll - VersionMajor=${versionMajor} VersionMinor=${versionMinor} (expected major=${VERSION_MAJOR})`,
        );
        firstPoll = false;
      }
      if (versionMajor !== VERSION_MAJOR) {
        console.warn(
          `[R3EReader] version mismatch: got ${versionMajor}, expected ${VERSION_MAJOR} - disconnecting`,
        );
        cleanup();
        scheduleReconnect();
        return;
      }

      const { ext, ...frame } = parseFrame(buf);
      // Check of the setup-export sign: r3e.h says SHM brake_bias = share toward the REAR.
      // Compare it with the "front/rear" pair the app shows for the same garage setting.
      const bias = readFloat(buf, "BrakeBias");
      if (bias >= 0 && Math.abs(bias - lastBiasLogged) > 0.0005) {
        lastBiasLogged = bias;
        console.log(
          `[R3E] brake bias SHM: dietro ${(bias * 100).toFixed(1)}% / davanti ${((1 - bias) * 100).toFixed(1)}%`,
        );
      }
      if (!tyreWindowLogged && frame.carSpeed > 30) {
        tyreWindowLogged = true;
        const w = ["FL", "FR", "RL", "RR"] as const;
        const per = (k: "Optimal" | "Cold" | "Hot" | "Center"): number[] =>
          w.map((x) => readFloat(buf, `TireTemp_${x}_${k}`));
        console.log(
          `[R3E] ${formatTyreWindow({
            type: [
              readInt32(buf, "TireTypeFront"),
              readInt32(buf, "TireTypeRear"),
            ],
            subtype: [
              readInt32(buf, "TireSubtypeFront"),
              readInt32(buf, "TireSubtypeRear"),
            ],
            optimal: per("Optimal"),
            cold: per("Cold"),
            hot: per("Hot"),
            centre: per("Center"),
          })}`,
        );
      }
      emitter.emit("r3e:frame", frame);
      detectBoundaries(frame, ext);
    } catch {
      cleanup();
      scheduleReconnect();
      return;
    }

    pollTimer = setTimeout(() => poll(), POLL_INTERVAL_MS);
  };

  const tryConnect = (): void => {
    if (stopped) return;

    try {
      if (!kernel32) {
        koffi = _require("koffi");
        const lib = koffi.load("kernel32.dll");

        kernel32 = {
          OpenFileMappingA: lib.func(
            "void* __stdcall OpenFileMappingA(uint32 dwDesiredAccess, int bInheritHandle, const char* lpName)",
          ),
          MapViewOfFile: lib.func(
            "void* __stdcall MapViewOfFile(void* hFileMappingObject, uint32 dwDesiredAccess, uint32 dwFileOffsetHigh, uint32 dwFileOffsetLow, size_t dwNumberOfBytesToMap)",
          ),
          UnmapViewOfFile: lib.func(
            "bool __stdcall UnmapViewOfFile(const void* lpBaseAddress)",
          ),
          CloseHandle: lib.func("bool __stdcall CloseHandle(void* hObject)"),
        } as Kernel32;
      }

      const handle = kernel32.OpenFileMappingA(FILE_MAP_READ, 0, SHM_NAME);
      if (isNullPtr(handle)) {
        scheduleReconnect();
        return;
      }

      const view = kernel32.MapViewOfFile(handle, FILE_MAP_READ, 0, 0, 0);
      if (isNullPtr(view)) {
        kernel32.CloseHandle(handle);
        scheduleReconnect();
        return;
      }

      mapHandle = handle;
      viewPtr = view;
      connected = true;
      emitter.emit("connected");
      poll();
    } catch (err) {
      console.error("[R3EReader] tryConnect error:", err);
      scheduleReconnect();
    }
  };

  // --- Mock mode ---

  let mockLapDist = 0;
  let mockLapNumber = 0;
  let mockSector = 0;

  const generateMockFrame = (dist: number, trackLength: number): R3EFrame => {
    const fraction = dist / trackLength;
    const isBraking = [0.08, 0.25, 0.45, 0.65, 0.82].some(
      (bz) => Math.abs(fraction - bz) < 0.02,
    );

    return {
      versionMajor: 3,
      versionMinor: 0,
      gamePaused: false,
      gameInMenus: false,
      gameInReplay: false,
      trackId: 1683,
      layoutId: 1684,
      trackName: "Circuit Zolder",
      layoutName: "Grand Prix",
      layoutLength: trackLength,
      sessionType: 1,
      sessionPhase: 5,
      completedLaps: mockLapNumber,
      currentLapValid: true,
      trackSector: mockSector,
      lapDistance: dist,
      lapDistanceFraction: fraction,
      lapTimeBestSelf: 92.5,
      sectorTimesBestSelf: [30.1, 31.2, 31.2],
      lapTimePreviousSelf: 93.0,
      lapTimeCurrentSelf: fraction * 93,
      sectorTimesCurrentSelf: [30.1, 31.2, 31.2],
      carModelId: 6349,
      carName: "Porsche 911 GT3 R",
      carSpeed: isBraking ? 120 + Math.random() * 20 : 200 + Math.random() * 30,
      gear: isBraking ? 3 : 5,
      engineRpm: isBraking ? 5500 : 7200,
      throttle: isBraking ? 0 : 0.85 + Math.random() * 0.15,
      brake: isBraking ? 0.6 + Math.random() * 0.3 : 0,
      steerInput: (Math.random() - 0.5) * 0.3,
      absActive: isBraking ? (Math.random() > 0.7 ? 1 : 0) : 0,
      tcActive: !isBraking ? (Math.random() > 0.9 ? 1 : 0) : 0,
      tcSetting: 5,
      absSetting: 5,
      brakeTempFL: 520 + Math.random() * 80,
      brakeTempFR: 525 + Math.random() * 80,
      brakeTempRL: 420 + Math.random() * 60,
      brakeTempRR: 415 + Math.random() * 60,
      tireTempFL: 90 + Math.random() * 10,
      tireTempFR: 92 + Math.random() * 10,
      tireTempRL: 88 + Math.random() * 8,
      tireTempRR: 87 + Math.random() * 8,
      fuelLeft: 80,
      fuelCapacity: 110,
      fuelPerLap: 3.2,
      posX: Math.cos(fraction * Math.PI * 2) * 500,
      posY: 0,
      posZ: Math.sin(fraction * Math.PI * 2) * 500,
      inPitlane: false,
      flagsCheckered: false,
    };
  };

  const generateMockFrames = (trackLength: number): CompactFrame[] => {
    const frames: CompactFrame[] = [];
    for (let d = 0; d < trackLength; d += 30) {
      const fraction = d / trackLength;
      const isBraking = [0.08, 0.25, 0.45, 0.65, 0.82].some(
        (bz) => Math.abs(fraction - bz) < 0.02,
      );
      frames.push({
        d,
        spd: isBraking ? 120 + Math.random() * 20 : 200 + Math.random() * 30,
        thr: isBraking ? 0 : 0.85 + Math.random() * 0.15,
        brk: isBraking ? 0.6 + Math.random() * 0.3 : 0,
        str: (Math.random() - 0.5) * 0.3,
        gear: isBraking ? 3 : 5,
        abs: isBraking ? (Math.random() > 0.7 ? 1 : 0) : 0,
        tc: !isBraking ? (Math.random() > 0.9 ? 1 : 0) : 0,
        tcs: 5,
        abss: 5,
        bt: [
          520 + Math.random() * 80,
          525 + Math.random() * 80,
          420 + Math.random() * 60,
          415 + Math.random() * 60,
        ],
        ts: Date.now(),
        wx: Math.cos(fraction * Math.PI * 2) * 500,
        wy: 0,
        wz: Math.sin(fraction * Math.PI * 2) * 500,
      });
    }
    return frames;
  };

  const pollMock = (): void => {
    if (stopped) return;

    const trackLength = 4011; // Zolder GP length
    mockLapDist += 30; // ~30m per 16ms at ~175km/h

    if (mockLapDist >= trackLength) {
      mockLapDist -= trackLength;
      mockLapNumber++;

      const lapData = {
        lapNumber: mockLapNumber,
        lapTime: 92.5 + Math.random() * 3,
        sectorTimes: [30.1, 31.2, 31.2],
        frames: generateMockFrames(trackLength),
        car: "6349",
        track: "1683",
        layout: "1684",
        layoutLength: trackLength,
        valid: true,
      };
      emitter.emit("lapComplete", lapData);
    }

    const newSector =
      mockLapDist < trackLength * 0.33
        ? 0
        : mockLapDist < trackLength * 0.66
          ? 1
          : 2;
    if (newSector !== mockSector) {
      emitter.emit("r3e:sectorComplete", mockSector, 30 + Math.random() * 2);
      mockSector = newSector;
    }

    const frame = generateMockFrame(mockLapDist, trackLength);
    emitter.emit("r3e:frame", frame);

    pollTimer = setTimeout(() => pollMock(), POLL_INTERVAL_MS);
  };

  const startMock = (): void => {
    connected = true;
    emitter.emit("connected");
    console.log("[R3EReader] Mock mode active");
    pollMock();
  };

  return {
    start: () => {
      stopped = false;
      tyreWindowLogged = false;
      lastBiasLogged = -1;
      if (isMock) startMock();
      else tryConnect();
    },

    stop: () => {
      stopped = true;
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      cleanup();
    },

    on: emitter.on.bind(emitter),
  };
};
