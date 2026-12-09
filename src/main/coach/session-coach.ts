/**
 * SessionCoachEngine - on-demand session analysis.
 *
 * Loads all laps, setups and prior analyses for a session from SQLite,
 * builds a session-level prompt, streams Claude response, persists a new
 * session_analyses_<game> row with incremental version.
 */

import Anthropic from "@anthropic-ai/sdk";
import type Database from "better-sqlite3";
import {
  buildCommentPrompt,
  buildDriverFeelPrompt,
  buildSessionPrompt,
  buildSynthesisPrompt,
  commentSystemPrompt,
  driverFeelSystemPrompt,
  sessionSystemPrompt,
  synthesisSystemPrompt,
} from "./prompt-builder.js";
import { computeSessionStats } from "./session-stats.js";
import { feelTelemetry, pickRemedy } from "./driver-feel.js";
import { findAms2Car } from "../ams2/ams2-car-lookup.js";
import {
  judgedLapsOfLastSegment,
  ladderFlags,
  stintReadyMessage,
  tyreTempsFixed,
} from "./setup-ladder.js";
import { decodeAlertCodes } from "../../shared/alert-types.js";
import type { PriceBook } from "./price-book.js";
import { getLanguage, tm } from "../i18n-main.js";
import {
  allowedSetupAdjustments,
  parseSynthesis,
  renderSynthesis,
  synthesisSchema,
} from "./synthesis-output.js";
import {
  parseAnalysisComments,
  parseSetupRow,
  tableFor,
} from "../db/setup-row.js";
import type {
  Alert,
  AnalysisComment,
  DriverFeel,
  GameSource,
  LapRow,
  SessionAnalysisRow,
  SessionRow,
  SessionSetupRow,
} from "../../shared/types.js";

/** Level-2 request timeout. 20min > the 15min the SDK would derive from 32000
 *  max_tokens; see the comment at the create() call for why it must be set. */
const DETAIL_TIMEOUT_MS = 20 * 60 * 1000;

export const isCreditOrQuotaError = (err: unknown): boolean => {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes("credit") ||
    msg.includes("balance") ||
    msg.includes("billing") ||
    msg.includes("quota") ||
    msg.includes("insufficient") ||
    msg.includes("payment") ||
    msg.includes("status code 402") ||
    msg.includes("status code 403") ||
    msg.includes("status code 429")
  );
};

export const buildAnthropicErrorMessage = (err: unknown): string => {
  const msg = err instanceof Error ? err.message.toLowerCase() : "";
  if (
    msg.includes("401") ||
    msg.includes("authentication") ||
    msg.includes("invalid") ||
    msg.includes("api key")
  ) {
    return tm("coach.error.invalidKey");
  }
  if (msg.includes("429") || msg.includes("rate") || msg.includes("too many")) {
    return tm("coach.error.rateLimit");
  }
  return tm("coach.error.quota");
};

type SessionCoachOptions = {
  db: Database.Database;
  prices: PriceBook;
  apiKey?: string;
  model?: string;
  // Fired once when a level starts working. Neither level streams: the renderer
  // only needs to know which version is in flight so it can hold the spinner.
  onStart?: (data: { sessionId: number; version: number }) => void;
  // analysis === null means the attempt ended without producing a row (API
  // error): the renderer uses it to release the spinner it holds while working.
  onDone?: (data: {
    sessionId: number;
    analysis: SessionAnalysisRow | null;
  }) => void;
  onError?: (message: string) => void;
};

export type SessionCoachEngine = {
  updateApiKey: (apiKey: string) => void;
  updateCornerNames: (names: Map<number, string>) => void;
  // The phrase to speak when the stint can be analysed, null while it cannot.
  stintReady: (sessionId: number, game: GameSource) => string | null;
  analyzeSession: (
    sessionId: number,
    game: GameSource,
    resolved?: { carName?: string; trackName?: string; layoutName?: string },
    // Live-session alerts (in-memory only in main.ts, never persisted).
    // undefined for a past session. leaderboardMode/fixedSetup are NOT params:
    // both levels read them off the session row via loadSessionBundle.
    alerts?: Alert[],
  ) => Promise<SessionAnalysisRow | null>;
  expandAnalysis: (
    analysisId: number,
    game: GameSource,
    resolved?: { carName?: string; trackName?: string; layoutName?: string },
    // Live-session alerts (in-memory only in main.ts, never persisted). Without
    // them the deep-dive ranks critical corners on an empty alert set — exactly
    // the section this level exists for. undefined for a past session.
    alerts?: Alert[],
    modelOverride?: string, // Level-2 model (anthropicModelDetail); default = base model
  ) => Promise<SessionAnalysisRow | null>;
  commentAnalysis: (
    analysisId: number,
    game: GameSource,
    comment: string,
    resolved?: { carName?: string; trackName?: string },
  ) => Promise<SessionAnalysisRow | null>;
  // "Sensazioni di guida": one setup change for the reported symptom, saved
  // as a comment of the analysis (spec 2026-12-08-sensazioni-guida-design.md).
  driverFeel: (
    analysisId: number,
    game: GameSource,
    feel: DriverFeel,
    resolved?: { carName?: string; trackName?: string },
    // false = no API key configured: only a "no remedy left" answer is possible
    canCallApi?: boolean,
  ) => Promise<SessionAnalysisRow | null>;
};

export const createSessionCoachEngine = (
  options: SessionCoachOptions,
): SessionCoachEngine => {
  const db = options.db;
  const model = options.model ?? "claude-haiku-4-5-20251001";
  let client = new Anthropic({
    apiKey: options.apiKey ?? process.env.ANTHROPIC_API_KEY,
  });
  let cornerNames = new Map<number, string>();

  /**
   * Shared session-data loader used by analyzeSession and expandAnalysis.
   * Returns null when the session row does not exist.
   * `beforeVersion` (expandAnalysis) restricts priorAnalyses to versions < it;
   * omitted (analyzeSession) returns all versions.
   */
  const loadSessionBundle = (
    game: GameSource,
    sessionId: number,
    opts?: { beforeVersion?: number },
  ): {
    session: SessionRow;
    laps: LapRow[];
    setups: SessionSetupRow[];
    priorAnalyses: SessionAnalysisRow[];
    flags: { leaderboardMode: boolean; fixedSetup: boolean };
  } | null => {
    const sessionsTable = tableFor(game, "sessions");
    const lapsTable = tableFor(game, "laps");
    const setupsTable = tableFor(game, "session_setups");
    const analysesTable = tableFor(game, "session_analyses");

    const sessionRow = db
      .prepare(`SELECT * FROM ${sessionsTable} WHERE id = ?`)
      .get(sessionId) as
      (Omit<SessionRow, "game"> & Record<string, unknown>) | undefined;
    if (!sessionRow) return null;

    const session: SessionRow = {
      id: sessionRow.id as number,
      game,
      car: sessionRow.car as string,
      track: sessionRow.track as string,
      layout: sessionRow.layout as string,
      session_type: sessionRow.session_type as string,
      started_at: sessionRow.started_at as string,
      ended_at: (sessionRow.ended_at as string | null) ?? null,
      best_lap: (sessionRow.best_lap as number | null) ?? null,
      lap_count: sessionRow.lap_count as number,
    };

    // Single source of truth for both levels: derived from the row the SELECT
    // above already carries, so no caller passes these in. Both columns are
    // NOT NULL DEFAULT 1, so a missing value can only mean a pre-migration row
    // and `!== 0` maps that to true.
    const flagOn = (v: unknown): boolean => v !== 0;

    const laps = db
      .prepare(
        `SELECT * FROM ${lapsTable} WHERE session_id = ? ORDER BY lap_number ASC`,
      )
      .all(sessionId) as LapRow[];

    const flags = {
      // The telemetry wins over a flag left off: fixed temperatures judge nothing.
      leaderboardMode:
        flagOn(sessionRow.leaderboard_mode) || tyreTempsFixed(laps),
      fixedSetup: flagOn(sessionRow.fixed_setup),
    };

    const setupRowsRaw = db
      .prepare(
        `SELECT * FROM ${setupsTable} WHERE session_id = ? ORDER BY loaded_at ASC, id ASC`,
      )
      .all(sessionId) as Array<{
      id: number;
      session_id: number;
      loaded_at: string;
      setup_json: string;
      setup_screenshots: string | null;
    }>;
    const setups: SessionSetupRow[] = setupRowsRaw.map(parseSetupRow);

    const priorAnalysesRaw = (
      opts?.beforeVersion != null
        ? db
            .prepare(
              `SELECT * FROM ${analysesTable} WHERE session_id = ? AND version < ? ORDER BY version ASC`,
            )
            .all(sessionId, opts.beforeVersion)
        : db
            .prepare(
              `SELECT * FROM ${analysesTable} WHERE session_id = ? ORDER BY version ASC`,
            )
            .all(sessionId)
    ) as Array<{
      id: number;
      session_id: number;
      version: number;
      synthesis: string;
      summary: string | null;
      detail: string | null;
      created_at: string;
      comments_json: string | null;
    }>;
    const priorAnalyses: SessionAnalysisRow[] = priorAnalysesRaw.map((r) => ({
      id: r.id,
      session_id: r.session_id,
      version: r.version,
      synthesis: r.synthesis,
      detail: r.detail,
      summary: r.summary,
      created_at: r.created_at,
      comments: parseAnalysisComments(r.comments_json),
    }));

    return { session, laps, setups, priorAnalyses, flags };
  };

  type AnalysisDbRow = {
    id: number;
    session_id: number;
    version: number;
    synthesis: string;
    summary: string | null;
    detail: string | null;
    created_at: string;
    comments_json: string | null;
    cost_l1: number | null;
    cost_l2: number | null;
  };
  const loadAnalysisRow = (
    game: GameSource,
    analysisId: number,
  ): AnalysisDbRow | undefined =>
    db
      .prepare(
        `SELECT * FROM ${tableFor(game, "session_analyses")} WHERE id = ?`,
      )
      .get(analysisId) as AnalysisDbRow | undefined;
  const appendComment = (
    game: GameSource,
    row: AnalysisDbRow,
    newComment: AnalysisComment,
  ): SessionAnalysisRow => {
    const comments = [...parseAnalysisComments(row.comments_json), newComment];
    db.prepare(
      `UPDATE ${tableFor(game, "session_analyses")} SET comments_json = ? WHERE id = ?`,
    ).run(JSON.stringify(comments), row.id);
    return {
      id: row.id,
      session_id: row.session_id,
      version: row.version,
      synthesis: row.synthesis,
      detail: row.detail,
      summary: row.summary,
      created_at: row.created_at,
      comments,
      cost_l1: row.cost_l1,
      cost_l2: row.cost_l2,
    };
  };

  return {
    updateApiKey: (apiKey) => {
      client = new Anthropic({ apiKey });
    },
    updateCornerNames: (names) => {
      cornerNames = names;
    },

    stintReady: (sessionId, game) => {
      const bundle = loadSessionBundle(game, sessionId);
      if (!bundle) return null;
      const statsOf = (laps: LapRow[], minJudgedLaps?: number) =>
        computeSessionStats({
          laps,
          bestLap: bundle.session.best_lap,
          setups: bundle.setups,
          cornerNames,
          game,
          car: bundle.session.car,
          minJudgedLaps,
          ...ladderFlags(game, bundle.flags),
        });
      const { setupLadder, setupOverview } = statsOf(bundle.laps);
      if (!setupLadder) return null;
      // The verdict before the last counted lap, judged on one lap less.
      const cut =
        setupLadder.lapsMissing > 0 && setupLadder.current === 1
          ? (bundle.laps.at(-1)?.lap_number ?? null)
          : setupLadder.lastJudgedLap;
      const before =
        cut == null
          ? null
          : statsOf(
              bundle.laps.filter((l) => l.lap_number < cut),
              1,
            );
      return stintReadyMessage(
        setupLadder,
        setupOverview,
        before?.setupLadder
          ? { ladder: before.setupLadder, overview: before.setupOverview }
          : null,
      );
    },

    analyzeSession: async (sessionId, game, resolved, alerts) => {
      const analysesTable = tableFor(game, "session_analyses");
      const bundle = loadSessionBundle(game, sessionId);
      if (!bundle) return null;
      const { session, laps, setups, priorAnalyses, flags } = bundle;

      const stats = computeSessionStats({
        laps,
        bestLap: session.best_lap,
        setups,
        alerts,
        cornerNames,
        game,
        car: session.car,
        // Both columns default to 1 for every game: see ladderFlags.
        ...ladderFlags(game, flags),
      });

      const prompt = buildSynthesisPrompt({
        session,
        laps,
        setups,
        priorAnalyses,
        cornerNames,
        carName: resolved?.carName,
        trackName: resolved?.trackName,
        layoutName: resolved?.layoutName,
        alerts,
        leaderboardMode: flags.leaderboardMode,
        fixedSetup: flags.fixedSetup,
        stats,
      });

      const nextVersion = (priorAnalyses.at(-1)?.version ?? 0) + 1;

      // Level 1 is NOT streamed to the UI: partial markdown rendering added no
      // value on a short output. The start signal opens the placeholder panel and
      // the finished text arrives in one go via onDone.
      options.onStart?.({ sessionId, version: nextVersion });

      // Level 1 is a JSON object (synthesis-output.ts): the setup action is
      // checked against the ladder/overview and the headings come from the locale.
      const allowed = allowedSetupAdjustments(stats);
      let synthesis: string;
      let summary: string;
      let cost: number | null;
      try {
        // Two short sections plus the voice text: 2k tokens covered Haiku's
        // typical output comfortably, but Sonnet tends to write longer prose for
        // the same instructions and occasionally hit that cap mid-sentence.
        // max_tokens is just a ceiling (billed by tokens actually generated),
        // so raising it costs nothing for a model that already finishes well
        // under it. Non-streaming create() mirrors commentAnalysis and expandAnalysis.
        const msg = await client.messages.create({
          model,
          max_tokens: 4000,
          system: synthesisSystemPrompt(getLanguage()),
          messages: [{ role: "user", content: prompt }],
          output_config: {
            format: { type: "json_schema", schema: synthesisSchema(allowed) },
          },
        });
        cost = options.prices.cost(
          model,
          msg.usage.input_tokens,
          msg.usage.output_tokens,
        );
        const parsed = parseSynthesis(
          msg.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
          allowed,
        );
        // A cut or refused answer is not valid JSON: nothing partial to save.
        if (!parsed) {
          options.onError?.(tm("coach.error.synthesisTruncated"));
          options.onDone?.({ sessionId, analysis: null });
          return null;
        }
        if (parsed.dropped.length > 0)
          console.warn(
            `[SessionCoach] L1 setup actions dropped: ${parsed.dropped.join(", ")}`,
          );
        // Decoded field by field: the codes must reach neither the saved text
        // nor the summary the TTS reads.
        const dec = (text: string) => decodeAlertCodes(tm, text);
        const { out } = parsed;
        synthesis = renderSynthesis(
          {
            ...out,
            summary: dec(out.summary),
            actions: out.actions.map((a) => ({ ...a, text: dec(a.text) })),
          },
          {
            synthesis: tm("analysis.heading.synthesis"),
            actions: tm("analysis.heading.actions"),
          },
        );
        summary = dec(out.voice);
      } catch (err) {
        console.error("[SessionCoach] Claude API error:", err);
        if (isCreditOrQuotaError(err)) {
          options.onError?.(buildAnthropicErrorMessage(err));
        }
        // Release the spinner opened by the start signal above.
        options.onDone?.({ sessionId, analysis: null });
        return null;
      }

      const createdAt = new Date().toISOString();

      const result = db
        .prepare(
          `INSERT INTO ${analysesTable} (session_id, version, synthesis, summary, created_at, cost_l1)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(sessionId, nextVersion, synthesis, summary, createdAt, cost);

      const analysis: SessionAnalysisRow = {
        id: Number(result.lastInsertRowid),
        session_id: sessionId,
        version: nextVersion,
        synthesis,
        detail: null,
        summary,
        created_at: createdAt,
        comments: [],
        cost_l1: cost,
        cost_l2: null,
      };

      options.onDone?.({ sessionId, analysis });
      return analysis;
    },

    expandAnalysis: async (
      analysisId,
      game,
      resolved,
      alerts,
      modelOverride,
    ) => {
      const useModel = modelOverride ?? model;
      const analysesTable = tableFor(game, "session_analyses");

      const row = db
        .prepare(`SELECT * FROM ${analysesTable} WHERE id = ?`)
        .get(analysisId) as
        | {
            id: number;
            session_id: number;
            version: number;
            synthesis: string;
            summary: string | null;
            detail: string | null;
            created_at: string;
            comments_json: string | null;
            cost_l1: number | null;
            cost_l2: number | null;
          }
        | undefined;
      if (!row) return null;
      const sessionId = row.session_id;

      const bundle = loadSessionBundle(game, sessionId, {
        beforeVersion: row.version,
      });
      if (!bundle) return null;
      const { session, laps, setups, priorAnalyses, flags } = bundle;

      const stats = computeSessionStats({
        laps,
        bestLap: session.best_lap,
        setups,
        alerts,
        cornerNames,
        game,
        car: session.car,
        ...ladderFlags(game, flags),
      });

      const prompt = buildSessionPrompt({
        session,
        laps,
        setups,
        priorAnalyses,
        cornerNames,
        carName: resolved?.carName,
        trackName: resolved?.trackName,
        layoutName: resolved?.layoutName,
        alerts,
        // This is the level that proposes setup changes: without fixedSetup it
        // would confidently suggest edits a Fixed Setup session cannot apply.
        leaderboardMode: flags.leaderboardMode,
        fixedSetup: flags.fixedSetup,
        stats,
        currentSynthesis: row.synthesis,
      });

      // Same start signal as Level 1: the version is already in the list, so the
      // renderer shows the spinner inside that item instead of a new panel.
      options.onStart?.({ sessionId, version: row.version });

      let fullText: string;
      let costL2: number | null;
      try {
        // Non-streaming like Level 1, despite the 32000-token cap: progressive
        // markdown re-parsing cost more than it showed.
        // withOptions({ timeout }) is REQUIRED here, not a precaution: a
        // non-streaming create() without a client-level timeout makes the SDK
        // derive one from max_tokens ((60min * max_tokens) / 128000 = 15min here)
        // and throw "Streaming is required for operations that may take longer
        // than 10 minutes" before any HTTP call, for any max_tokens > 21333.
        // An explicit timeout on the client suppresses the guard; a per-request
        // one does not (the check reads client options only).
        // No cache_control here, deliberately. A breakpoint on this system block
        // caches ~1050 tokens, below the 4096-token floor of the default
        // claude-haiku-4-5, so it silently never wrote an entry; and the block
        // is the one part Level 1 and Level 2 do NOT share (different system
        // prompts diverge the prefix before the shared context is reached), so
        // even above the floor it could only be hit by re-expanding within the
        // TTL - which the UI has no path for. The reusable prefix is the shared
        // buildSessionContext, and caching it means moving the per-level format
        // rules out of both system prompts into a trailing user block; not worth
        // the output-format risk for ~0.003 USD per analysis.
        const finalMsg = await client
          .withOptions({ timeout: DETAIL_TIMEOUT_MS })
          .messages.create({
            model: useModel,
            max_tokens: 32000,
            system: sessionSystemPrompt(getLanguage()),
            messages: [{ role: "user", content: prompt }],
          });
        fullText = decodeAlertCodes(
          tm,
          finalMsg.content
            .map((b) => (b.type === "text" ? b.text : ""))
            .join(""),
        );

        // The real cost of a deep-dive, which is the only reliable way to know
        // how close `out` runs to the 32000 cap and whether the prompt is
        // growing. Cache counters dropped with the breakpoint: nothing writes a
        // cache on this path, so they would print 0 forever.
        const u = finalMsg.usage;
        costL2 = options.prices.cost(useModel, u.input_tokens, u.output_tokens);
        console.log(
          `[SessionCoach] L2 usage model=${useModel} ` +
            `in=${u.input_tokens} out=${u.output_tokens}`,
        );

        if (finalMsg.stop_reason === "max_tokens") {
          options.onError?.(tm("coach.error.detailTruncated"));
        }
      } catch (err) {
        console.error("[SessionCoach] expand API error:", err);
        if (isCreditOrQuotaError(err)) {
          options.onError?.(buildAnthropicErrorMessage(err));
        }
        // Release the spinner opened by the start signal above.
        options.onDone?.({ sessionId, analysis: null });
        return null;
      }

      db.prepare(
        `UPDATE ${analysesTable} SET detail = ?, cost_l2 = ? WHERE id = ?`,
      ).run(fullText, costL2, analysisId);

      const analysis: SessionAnalysisRow = {
        id: row.id,
        session_id: sessionId,
        version: row.version,
        synthesis: row.synthesis,
        detail: fullText,
        summary: row.summary,
        created_at: row.created_at,
        comments: parseAnalysisComments(row.comments_json),
        cost_l1: row.cost_l1,
        cost_l2: costL2,
      };

      options.onDone?.({ sessionId, analysis });
      return analysis;
    },

    commentAnalysis: async (analysisId, game, comment, resolved) => {
      const row = loadAnalysisRow(game, analysisId);
      if (!row) return null;

      const priorComments = parseAnalysisComments(row.comments_json);
      // Same "Computed Data" block the analysis itself was built from: a
      // driver comment can ask about a computed fact (e.g. temperatura,
      // meteo) that never made it into the rendered synthesis/detail text,
      // which is otherwise all this prompt would have to work with.
      const bundle = loadSessionBundle(game, row.session_id);
      const stats = bundle
        ? computeSessionStats({
            laps: bundle.laps,
            bestLap: bundle.session.best_lap,
            setups: bundle.setups,
            cornerNames,
            game,
            car: bundle.session.car,
            ...ladderFlags(game, bundle.flags),
          })
        : undefined;
      const prompt = buildCommentPrompt({
        // Both levels, not just the synthesis: the concrete setup proposals live
        // in `detail`, so a comment like "quel parametro non lo posso toccare"
        // was answered by a model that could not see the parameter.
        analysisText: row.detail
          ? `${row.synthesis}\n\n${row.detail}`
          : row.synthesis,
        priorComments,
        comment,
        carName: resolved?.carName,
        trackName: resolved?.trackName,
        game,
        stats,
      });

      let responseText: string;
      let commentCost: number | null;
      try {
        const msg = await client.messages.create({
          model,
          max_tokens: 2000,
          system: commentSystemPrompt(getLanguage()),
          messages: [{ role: "user", content: prompt }],
        });
        commentCost = options.prices.cost(
          model,
          msg.usage.input_tokens,
          msg.usage.output_tokens,
        );
        responseText = decodeAlertCodes(
          tm,
          msg.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
        );
      } catch (err) {
        console.error("[SessionCoach] comment API error:", err);
        if (isCreditOrQuotaError(err)) {
          options.onError?.(buildAnthropicErrorMessage(err));
        }
        return null;
      }

      return appendComment(game, row, {
        comment,
        response: responseText,
        created_at: new Date().toISOString(),
        cost: commentCost,
      });
    },

    driverFeel: async (analysisId, game, feel, resolved, canCallApi = true) => {
      const row = loadAnalysisRow(game, analysisId);
      if (!row) return null;
      const bundle = loadSessionBundle(game, row.session_id);
      if (!bundle) return null;
      const { session, laps, setups } = bundle;
      const flags = ladderFlags(game, bundle.flags);
      const stats = computeSessionStats({
        laps,
        bestLap: session.best_lap,
        setups,
        cornerNames,
        game,
        car: session.car,
        ...flags,
      });
      // The setup of the last lap's segment, as session-stats feeds the ladder.
      const setup = setups.find((x) => x.id === laps.at(-1)?.setup_id);
      const decision = pickRemedy({
        feel,
        game,
        params: setup?.setup.params ?? null,
        ladder: stats.setupLadder,
        overview: stats.setupOverview,
        fixedSetup: flags.fixedSetup,
        leaderboardMode: flags.leaderboardMode,
        driveline:
          game === "ams2"
            ? (findAms2Car(session.car)?.driveline ?? null)
            : null,
      });
      const comment = tm("feel.comment", {
        symptom: tm(`feel.symptom.${feel.symptom}`),
        phase: tm(`feel.phase.${feel.phase}`),
        speed: tm(`feel.speed.${feel.speed}`),
      });

      if (decision.kind === "none")
        return appendComment(game, row, {
          comment,
          response: tm("feel.none", {
            levers: decision.unavailable
              .map((l) => tm(`feel.lever.${l}`))
              .join(", "),
          }),
          created_at: new Date().toISOString(),
          cost: null,
        });

      if (!canCallApi) return null;
      const prompt = buildDriverFeelPrompt({
        feel,
        decision,
        telemetry: feelTelemetry(feel, judgedLapsOfLastSegment(laps, flags)),
        game,
        setupLabel: setup ? (setup.setup.name ?? setup.setup.carFound) : null,
        carName: resolved?.carName,
        trackName: resolved?.trackName,
      });
      try {
        const msg = await client.messages.create({
          model,
          max_tokens: 1000,
          system: driverFeelSystemPrompt(getLanguage()),
          messages: [{ role: "user", content: prompt }],
        });
        return appendComment(game, row, {
          comment,
          response: decodeAlertCodes(
            tm,
            msg.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
          ),
          created_at: new Date().toISOString(),
          cost: options.prices.cost(
            model,
            msg.usage.input_tokens,
            msg.usage.output_tokens,
          ),
        });
      } catch (err) {
        console.error("[SessionCoach] driver feel API error:", err);
        if (isCreditOrQuotaError(err)) {
          options.onError?.(buildAnthropicErrorMessage(err));
        }
        return null;
      }
    },
  };
};
