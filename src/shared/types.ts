/**
 * Shared types for R3E Voice Coach.
 * Used by both main process and renderer.
 */

// --- Alert System ---

export type AlertPriority = 1 | 2 | 3;

export type AlertType =
  | "BRAKE_TEMP_CRITICAL"
  | "TC_ANOMALY"
  | "ABS_ANOMALY"
  | "LATE_BRAKE"
  | "SLOW_THROTTLE"
  | "TRAIL_BRAKING"
  | "COASTING"
  | "BRAKE_THROTTLE_OVERLAP";

export type Alert = {
  type: AlertType;
  priority: AlertPriority;
  zone: number;
  dist: number;
  lap: number;
  // Spoken/UI text in the language active when the alert fired.
  message: string;
  // Language-neutral source of `message`: the Claude prompt re-renders it in English.
  messageKey: string;
  messageVars: Record<string, string | number>;
  immediate: boolean;
  data?: Record<string, unknown>;
  timestamp: number;
};

// --- Deviation from baseline ---

export type DeviationType =
  | "LATE_BRAKE"
  | "SLOW_THROTTLE"
  | "TRAIL_BRAKING"
  | "COASTING"
  | "BRAKE_THROTTLE_OVERLAP";

export type Deviation = {
  type: DeviationType;
  zone: number;
  dist: number;
  delta: number;
  messageKey: string;
  messageVars: Record<string, string | number>;
};

// --- Active game source ---

export type GameSource = "r3e" | "ace" | "ams2";

// --- Minimal frame interface used by RuleEngine and ZoneTracker ---

export interface GameFrame {
  lapDistance: number; // metres from start line
  tcActive: number; // 0 or 1
  absActive: number; // 0 or 1
  brakeTempFL: number; // °C, -1 if unavailable
  brakeTempFR: number;
  brakeTempRL: number;
  brakeTempRR: number;
}

// --- Frame (compact, from R3EReader) ---

export type CompactFrame = {
  d: number; // lapDistance
  spd: number; // speed km/h
  thr: number; // throttle 0-1
  brk: number; // brake 0-1
  str: number; // steer input
  gear: number;
  abs: number; // ABS active 0-1
  tc: number; // TC active 0-1
  bt: number[]; // brake temps [FL, FR, RL, RR]
  // Aid presets (per-frame; R3E: 1=max invasive, 6=min/off; ACE: uint8, car-dependent range)
  tcs?: number;
  abss?: number;
  ts: number; // timestamp ms
  // Extended fields, decided per channel: a reader omits what its game cannot
  // supply (AMS2 has no slip ratio) rather than sending a zero for it.
  // Per-game coverage table: src/main/CLAUDE.md.
  rpm?: number; // engine RPM
  gLat?: number; // lateral G-force (g)
  gLon?: number; // longitudinal G-force (g)
  tp?: number[]; // tyre pressures PSI [FL, FR, RL, RR]
  sr?: number[]; // slip ratios [FL, FR, RL, RR] (negative = locking)
  sus?: number[]; // suspension travel m [FL, FR, RL, RR]
  rh?: number[]; // ride height m [FL, FR, RL, RR] (ACE: per axle, [F, F, R, R])
  wl?: number[]; // wheel load N [FL, FR, RL, RR] (R3E, ACE; absent on AMS2)
  fuel?: number; // fuel in the tank, litres (R3E, ACE)
  tt?: number[]; // tyre temps °C [FL, FR, RL, RR]
  tti?: number[]; // tyre surface temp °C, inner shoulder [FL, FR, RL, RR]
  ttc?: number[]; // tyre surface temp °C, centre [FL, FR, RL, RR]
  tto?: number[]; // tyre surface temp °C, outer shoulder [FL, FR, RL, RR]
  ttcold?: number[]; // the game's own "cold" threshold per wheel °C (R3E `TireTemp_*_Cold`)
  at?: number; // ambient air temperature °C (ACE, AMS2)
  rt?: number; // road/track surface temperature °C (ACE, AMS2)
  rain?: number; // rain density 0-1 (AMS2 only)
  wind?: number; // wind speed m/s (AMS2 only)
  cloud?: number; // cloud brightness 0-1 (AMS2 only)
  // World-space position (metres) - used for track-map rendering
  wx?: number;
  wy?: number;
  wz?: number;
};

// --- Track map geometry (cached per game/car/track/layout) ---

export type TrackMapBounds = {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
};

export type TrackMapGeometry = {
  svgPath: string; // "M x0 z0 L x1 z1 ..." in world coordinates
  bounds: TrackMapBounds;
  sampleCount: number;
  layoutLength: number;
};

// --- Zone aggregate (from LapRecorder) ---

export type ZoneData = {
  zone: number;
  dist: number;
  avgSpeedKmh: number;
  minSpeedKmh: number;
  maxBrakePct: number;
  avgThrottlePct: number;
  maxSteerAbs: number;
  steerDuringBrake: number;
  brakeFrames: number;
  throttleFrames: number;
  coastFrames: number;
  overlapFrames: number;
  tcActivations: number; // number of TC engagement events (rising edges)
  absActivations: number; // number of ABS engagement events (rising edges)
  tcActiveFrames?: number; // total frames TC was cutting (old laps: duration = frames * 16ms)
  absActiveFrames?: number; // total frames ABS was active (old laps: duration = frames * 16ms)
  // Durations from the frame timestamps (the poll runs at ~31ms on Windows, not 16)
  tcActiveMs?: number;
  absActiveMs?: number;
  overlapMs?: number;
  brakeStartDist: number | null;
  brakeEndDist: number | null;
  throttlePickupDist: number | null;
  // Aid presets (stored once on zone 0 per lap; R3E: 1=max invasive, 6=min/off; ACE: uint8 car-dependent)
  tcSetting?: number;
  absSetting?: number;
  // Brake temps averaged over zone (°C, -1 if unavailable for this car)
  avgBrakeTempC?: [number, number, number, number]; // FL FR RL RR
  // Extended, per channel: present only when the source frames carried it
  avgRpm?: number;
  maxGLat?: number; // peak lateral G-force magnitude
  maxGLon?: number; // peak longitudinal G-force magnitude (braking)
  avgTyrePressure?: [number, number, number, number]; // PSI FL/FR/RL/RR
  avgSlipRatio?: [number, number, number, number]; // FL/FR/RL/RR
  // Same channel, split by drivetrain phase: throttle>5% (power diff engages)
  // vs throttle<=5% (coast diff engages: braking + coasting combined).
  avgSlipRatioThrottle?: [number, number, number, number]; // FL/FR/RL/RR
  avgSlipRatioRelease?: [number, number, number, number]; // FL/FR/RL/RR
  avgSuspTravel?: [number, number, number, number]; // m FL/FR/RL/RR
  avgTyreTempC?: [number, number, number, number]; // °C FL/FR/RL/RR
  avgTyreTempInnerC?: [number, number, number, number]; // surface °C, inner shoulder FL/FR/RL/RR
  avgTyreTempCenterC?: [number, number, number, number]; // surface °C, centre FL/FR/RL/RR
  tyreColdC?: [number, number, number, number]; // game's "cold" threshold °C per wheel (R3E): below it the tyre is out of its window
  avgTyreTempOuterC?: [number, number, number, number]; // surface °C, outer shoulder FL/FR/RL/RR
  avgAirTempC?: number; // ambient air temp °C, averaged over the zone
  avgRoadTempC?: number; // road/track surface temp °C, averaged over the zone
  avgRainDensity?: number; // rain density 0-1, averaged over the zone (AMS2 only)
  avgWindSpeed?: number; // wind speed m/s, averaged over the zone (AMS2 only)
  avgCloudBrightness?: number; // cloud brightness 0-1, averaged over the zone (AMS2 only)
  // Setup-ladder event counts (integers, see main/ladder-counters.ts). The two
  // brake counts are on every zone with frames; the sr-based ones only when the
  // zone's frames carried `sr`; the corner ones only on zones where a corner
  // starts, and only when the lap carried `gLat`.
  hardBrakeFrames?: number; // frames with brake > 30%
  absHardBrakeFrames?: number; // of those, frames with ABS active
  srHardBrakeFrames?: number; // hard-brake frames that carry `sr` (denominator for the lock counts)
  lockFramesFront?: number; // hard-brake frames with a front wheel locking
  lockFramesRear?: number; // hard-brake frames with a rear wheel locking
  downshifts?: number; // downshifts under braking or lifted throttle
  nervousDownshifts?: number; // of those, a rear wheel locking within 500 ms
  exitFrames?: number; // frames on throttle while steering (corner exit)
  spinFramesFront?: number; // exit frames with left/right front slip asymmetry
  spinFramesRear?: number; // exit frames with left/right rear slip asymmetry
  cornersEntry?: number; // corners with valid entry and mid-corner phases
  cornersEntryUnder?: number; // of those, understeer on entry
  cornersEntryOver?: number; // of those, oversteer on entry
  cornersExit?: number; // corners with valid exit and mid-corner phases
  cornersExitOver?: number; // of those, oversteer on exit
  // Same presence as cornersEntry. Speed class = mean speed of the mid phase.
  cornersSlow?: number; // corners with a valid mid phase below 120 km/h
  cornersSlowUnder?: number; // of those, understeer at mid-corner
  cornersSlowOver?: number; // of those, oversteer at mid-corner
  kSlowSum?: number; // sum of the mid-phase mean k of the slow corners
  cornersFast?: number; // corners with a valid mid phase above 160 km/h
  cornersFastUnder?: number; // of those, understeer at mid-corner
  cornersFastOver?: number; // of those, oversteer at mid-corner
  kFastSum?: number; // sum of the mid-phase mean k of the fast corners
  // Chassis counters (see main/chassis-counters.ts). Each family is present only
  // when the zone's frames carried its source channel: rh, wl, gLat.
  rideHeight?: RideHeightSums;
  bottoming?: BottomingCounts;
  loadFit?: LoadFitSums;
  straightSteer?: StraightSteer;
};

export type RideHeightSums = {
  minF: number;
  minR: number; // m, minimum over the zone
  straightF: number;
  straightR: number;
  straightN: number; // fast-straight sums
  midF: number;
  midR: number;
  midN: number; // mid-corner sums
};

export type BottomingCounts = {
  straight: number;
  brake: number;
  other: number; // events by phase
  upset: number; // brake/other events followed by an upset
  front: number;
  rear: number; // events by axle
  straightFront: number;
  straightRear: number; // fast-straight events by axle
  upsetFront: number;
  upsetRear: number; // upsetting events by axle
};

export type LoadFitSums = {
  n: number;
  sx: number;
  sxx: number; // x = v² (m²/s²)
  syF: number;
  syR: number;
  sxyF: number;
  sxyR: number; // y = axle load (N)
  fuelSum: number;
  fuelN: number;
  nLow?: number; // samples below 120 km/h (absent before 2026-10-27)
};

export type StraightSteer = { metres: number; reversals: number };

// --- Lap Record ---

export type LapRecord = {
  lapNumber: number;
  lapTime: number; // seconds
  sectorTimes: number[]; // [s1, s2, s3] seconds; [-1,-1,-1] if unavailable
  valid: boolean;
  game?: GameSource; // source game; defaults to "r3e" if absent
  car: string; // numeric ID (R3E) or string slug (ACE), e.g. "6349" or "ks_porsche_718_gt4"
  track: string; // numeric ID (R3E) or string slug (ACE)
  layout: string; // numeric ID (R3E) or config string (ACE)
  carName?: string; // resolved display name (R3E) or same as car (ACE)
  trackName?: string; // resolved display name (R3E) or same as track (ACE)
  layoutName?: string; // resolved display name (R3E) or same as layout (ACE)
  layoutLength: number; // meters
  frames: CompactFrame[];
  zones: ZoneData[];
  recordedAt: string; // ISO timestamp
};

// --- R3E Connection Status ---

export type GameStatus = {
  connected: boolean; // true if at least one game is connected
  r3eConnected: boolean;
  aceConnected: boolean;
  ams2Connected: boolean;
  calibrating: boolean;
  lapsToCalibration: number;
  car: string | null;
  track: string | null;
  layout: string | null;
  game: GameSource; // currently active game
};

// --- Session & Lap (from SQLite) ---

export type SessionRow = {
  id: number;
  game: GameSource;
  car: string;
  track: string;
  layout: string;
  session_type: string;
  started_at: string;
  ended_at: string | null;
  best_lap: number | null;
  lap_count: number;
  // Resolved display names (populated by queries)
  car_name?: string;
  track_name?: string;
  layout_name?: string;
  car_class_name?: string;
  analysis_count?: number;
  leaderboard_mode?: number;
  fixed_setup?: number;
};

export type LapRow = {
  id: number;
  session_id: number;
  setup_id: number | null;
  lap_number: number;
  lap_time: number;
  sector1: number | null;
  sector2: number | null;
  sector3: number | null;
  valid: boolean;
  zones_json: string | null;
  recorded_at: string;
};

export type SessionSetupRow = {
  id: number;
  session_id: number;
  loaded_at: string;
  setup: SetupData;
  setup_screenshots: string | null;
  /** Circuito della sessione di provenienza. Valorizzato solo dalle query
   *  cross-circuito (import AMS2 "stessa auto, tutti i circuiti"). */
  track?: string;
};

export type AnalysisComment = {
  comment: string;
  response: string;
  created_at: string;
  /** Estimated USD cost of the call; absent for rows saved before this field. */
  cost?: number | null;
};

export type SessionAnalysisRow = {
  id: number;
  session_id: number;
  version: number;
  synthesis: string; // ex template_v3 — Analisi sintetica (Livello 1)
  detail: string | null; // Analisi approfondita (Livello 2, on-demand)
  summary: string | null; // ex section5_summary — estratto TTS
  created_at: string;
  comments: AnalysisComment[];
  /** Estimated USD cost of the Level-1 / Level-2 call (null: unknown model). */
  cost_l1?: number | null;
  cost_l2?: number | null;
};

export type SessionDetail = {
  session: SessionRow;
  laps: LapRow[];
  setups: SessionSetupRow[];
  analyses: SessionAnalysisRow[];
  /** Setup attivo. Valorizzato solo da session:getCurrent — per una sessione
   *  storica non esiste un "setup in uso". */
  activeSetupId?: number | null;
};

// --- Driver feel (the "Sensazioni di guida" consult) ---

export type FeelSymptom = "under" | "over";
export type FeelPhase = "entry" | "mid" | "exit";
export type FeelSpeed = "slow" | "fast";
export type DriverFeel = {
  symptom: FeelSymptom;
  phase: FeelPhase;
  speed: FeelSpeed;
};

// --- Setup decoding ---

export type SetupParam = {
  category: string;
  parameter: string;
  value: string;
  limit?: "min" | "max"; // R3E only: the raw value is at the end of its range
};

export type SetupData = {
  name?: string; // display name for the setup (filename for ACE, carFound for R3E)
  carVerified: boolean;
  carFound: string;
  setupText: string; // free-form markdown summary
  params: SetupParam[]; // structured list of parameters
  screenshots: string[]; // filenames used
};

// --- Parsed frame from R3E shared memory (full) ---

export type R3EFrame = {
  versionMajor: number;
  versionMinor: number;
  gamePaused: boolean;
  gameInMenus: boolean;
  gameInReplay: boolean;

  // Session
  trackId: number;
  layoutId: number;
  trackName: string;
  layoutName: string;
  layoutLength: number;
  sessionType: number;
  sessionPhase: number;

  // Lap
  completedLaps: number;
  currentLapValid: boolean;
  trackSector: number;
  lapDistance: number;
  lapDistanceFraction: number;

  // Timing
  lapTimeBestSelf: number;
  sectorTimesBestSelf: number[];
  lapTimePreviousSelf: number;
  lapTimeCurrentSelf: number;
  sectorTimesCurrentSelf: number[];

  // Vehicle
  carModelId: number;
  carName: string;
  carSpeed: number; // km/h (converted from m/s)
  gear: number;
  engineRpm: number; // converted from rad/s

  // Inputs
  throttle: number; // 0-1
  brake: number; // 0-1
  steerInput: number;

  // Aids
  absActive: number; // 0-1
  tcActive: number; // 0-1
  // Aid presets from garage (R3E: 1=max invasive, 6=min/off; 0=not yet read from SHM)
  tcSetting: number;
  absSetting: number;

  // Temps
  brakeTempFL: number;
  brakeTempFR: number;
  brakeTempRL: number;
  brakeTempRR: number;

  // Tires
  tireTempFL: number;
  tireTempFR: number;
  tireTempRL: number;
  tireTempRR: number;

  // Fuel
  fuelLeft: number;
  fuelCapacity: number;
  fuelPerLap: number;

  // Position
  posX: number;
  posY: number;
  posZ: number;

  // Flags
  inPitlane: boolean;
  flagsCheckered: boolean;
};

// --- Azure TTS voice info ---

export type AzureVoice = {
  Name: string;
  DisplayName: string;
  LocalName: string;
  ShortName: string;
  Gender: "Female" | "Male";
  Locale: string;
  LocaleName: string;
  SecondaryLocaleList?: string[];
  SampleRateHertz: string;
  VoiceType: string;
  Status: string;
  VoiceTag?: {
    ModelSeries?: string[];
    Source?: string[];
    TailoredScenarios?: string[];
    VoicePersonalities?: string[];
  };
};

export type AnthropicModelInfo = {
  id: string;
  display_name: string;
};

// --- electronAPI exposed via preload ---

export type SessionStartResult =
  | {
      ok: true;
      sessionId: number;
      game: GameSource;
      car: string;
      track: string;
    }
  | { ok: false; reason: string };

export type SessionListParams = {
  page?: number;
  pageSize?: number;
  game?: GameSource | null;
  car?: string | null;
  track?: string | null;
  sort?: "asc" | "desc";
};

export type SessionListResult = {
  items: SessionRow[];
  total: number;
  page: number;
  pageSize: number;
};

export type UpdateProgress = {
  percent: number;
  transferred: number;
  total: number;
};

export type ElectronAPI = {
  // Push channels (Main → Renderer)
  // Each method returns a cleanup function that removes the listener.
  onFrame: (callback: (data: R3EFrame) => void) => () => void;
  onLapComplete: (callback: (data: LapRecord) => void) => () => void;
  onStatus: (callback: (data: GameStatus) => void) => () => void;
  onInputTrigger: (callback: () => void) => () => void;
  onVoiceChunk: (callback: (data: { token: string }) => void) => () => void;
  // listenAgain: the main process is waiting for a follow-up (answer to "quale
  // gioco?", or a question after a wake call) - the renderer re-arms the mic.
  onVoiceDone: (
    callback: (data: { answer: string; listenAgain?: boolean }) => void,
  ) => () => void;
  onVoiceAudio: (callback: (data: unknown) => void) => () => void;
  onAppError: (callback: (data: { message: string }) => void) => () => void;

  // Session push channels
  onSessionStarted: (callback: (data: SessionRow) => void) => () => void;
  onSessionClosed: (
    callback: (data: { id: number; game: GameSource }) => void,
  ) => () => void;
  onSessionLapAdded: (
    callback: (data: {
      sessionId: number;
      game: GameSource;
      lap: LapRow;
    }) => void,
  ) => () => void;
  onSessionSetupLoaded: (
    callback: (data: {
      sessionId: number;
      game: GameSource;
      setup: SessionSetupRow;
      /** false = the setup was only stored, it is not the one in use */
      activate?: boolean;
    }) => void,
  ) => () => void;
  onSessionAnalysisStart: (
    callback: (data: { sessionId: number; version: number }) => void,
  ) => () => void;
  onSessionAnalysisDone: (
    callback: (data: {
      sessionId: number;
      analysis: SessionAnalysisRow;
    }) => void,
  ) => () => void;

  // Config
  configGet: (key: string) => Promise<unknown>;
  configSet: (key: string, value: unknown) => Promise<void>;

  // Session lifecycle
  sessionStart: (game: GameSource) => Promise<SessionStartResult>;
  sessionEnd: () => Promise<void>;
  sessionUpdateFlags: (params: {
    sessionId?: number;
    game?: GameSource;
    leaderboardMode: boolean;
    fixedSetup: boolean;
  }) => Promise<void>;
  sessionAnalyze: (params?: {
    sessionId?: number;
    game?: GameSource;
  }) => Promise<{ ok: boolean; reason?: string }>;
  sessionLoadSetup: (params: {
    setup: SetupData;
    sessionId?: number;
    game?: GameSource;
    /** false = store the setup without making it the active one (default: true) */
    activate?: boolean;
  }) => Promise<{ setupId: number }>;
  sessionList: (params: SessionListParams) => Promise<SessionListResult>;
  sessionGetCurrent: () => Promise<SessionDetail | null>;
  sessionGetDetail: (params: {
    id: number;
    game: GameSource;
  }) => Promise<SessionDetail | null>;
  sessionExportPdf: (params: {
    id: number;
    game: GameSource;
  }) => Promise<string | null>;
  sessionDelete: (params: { id: number; game: GameSource }) => Promise<void>;
  sessionDeleteAll: (
    items: Array<{ id: number; game: GameSource }>,
  ) => Promise<void>;
  sessionDeleteAnalysis: (params: {
    id: number;
    game: GameSource;
  }) => Promise<void>;
  sessionCommentAnalysis: (params: {
    id: number;
    game: GameSource;
    comment: string;
  }) => Promise<{
    ok: boolean;
    reason?: string;
    analysis?: SessionAnalysisRow;
  }>;
  sessionDriverFeel: (params: {
    id: number;
    game: GameSource;
    feel: DriverFeel;
  }) => Promise<{
    ok: boolean;
    reason?: string;
    analysis?: SessionAnalysisRow;
  }>;
  sessionExpandAnalysis: (params: {
    analysisId: number;
    game: GameSource;
  }) => Promise<{ ok: boolean; reason?: string }>;
  sessionDeleteSetup: (params: {
    id: number;
    game: GameSource;
  }) => Promise<{ ok: true } | { ok: false; lapCount: number }>;
  sessionRenameSetup: (params: {
    id: number;
    game: GameSource;
    name: string;
  }) => Promise<void>;
  sessionUpdateSetup: (params: {
    id: number;
    game: GameSource;
    setup: SetupData;
  }) => Promise<
    { ok: true; row: SessionSetupRow } | { ok: false; reason: string }
  >;
  sessionReopen: (params: {
    id: number;
    game: GameSource;
  }) => Promise<SessionStartResult>;
  sessionGetSetupHistory: (params: {
    car: string;
    /** Omessi = nessun filtro circuito/layout (import AMS2 cross-circuito). */
    track?: string;
    layout?: string;
    game: GameSource;
  }) => Promise<SessionSetupRow[]>;
  sessionReuseSetup: (params: { setupId: number }) => Promise<void>;

  // Lap telemetry frames (on demand)
  lapGetFrames: (params: {
    id: number;
    game: GameSource;
  }) => Promise<CompactFrame[]>;
  lapAssignSetup: (params: {
    lapId: number;
    setupId: number | null;
    game: GameSource;
  }) => Promise<void>;
  lapDelete: (params: { id: number; game: GameSource }) => Promise<void>;

  // Track map geometry (cached per game/track/layout - global across cars)
  trackMapGet: (params: {
    game: GameSource;
    track: string;
    layout: string;
  }) => Promise<TrackMapGeometry | null>;

  // Voice coach
  voiceQuery: (question: string) => Promise<void>;

  // Azure STT
  sttTranscribe: (
    audioBuffer: ArrayBuffer,
    mimeType?: string,
  ) => Promise<string>;

  // Azure TTS
  ttsGetVoices: () => Promise<AzureVoice[]>;
  ttsSynthesize: (text: string) => Promise<unknown>;
  ttsTest: (voiceName: string) => Promise<unknown>;

  // Anthropic models (live list for the analysis model selector)
  anthropicListModels: () => Promise<AnthropicModelInfo[]>;

  // Window
  windowClose: () => void;
  windowMinimize: () => void;
  windowMaximize: () => void;

  // Telemetry log
  telemetryLogGetDir: () => Promise<string>;

  // ACE Setup analysis (file-based)
  aceListSetupCars: () => Promise<string[]>;
  aceListSetupTracks: (params: { car: string }) => Promise<string[]>;
  aceListSetupFiles: (params: {
    car: string;
    track: string;
  }) => Promise<
    Array<{ filename: string; filePath: string; modifiedAt: string }>
  >;
  aceReadSetup: (params: { filePath: string }) => Promise<SetupData>;

  // AMS2 Setup analysis (screenshot → Claude Vision)
  listScreenshots: () => Promise<
    Array<{
      name: string;
      thumbnailB64: string;
      alreadyUsed?: { setupName: string; loadedAt: string; sessionId: number };
    }>
  >;
  decodeSetup: (params: {
    filenames: string[];
    expectedCar: string;
  }) => Promise<{ setup: SetupData; cost: number | null }>;

  // Reader control
  readerReset: (game: GameSource) => Promise<void>;

  // Auto-update
  onUpdateAvailable: (
    callback: (data: { version: string }) => void,
  ) => () => void;
  onUpdateProgress: (callback: (data: UpdateProgress) => void) => () => void;
  onUpdateError: (callback: (data: { message: string }) => void) => () => void;
  updatePending: () => Promise<string | null>;
  updateDownload: () => Promise<void>;
};

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
