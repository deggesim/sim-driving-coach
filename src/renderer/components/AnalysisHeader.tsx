import { useState, useEffect } from "react";
import { Badge, Button, Form } from "react-bootstrap";
import { useTranslation } from "react-i18next";
import { formatLapTime } from "../../shared/format";
import { useIPCStore } from "../store/ipcStore";
import { useSessionStore } from "../store/sessionStore";
import { GameBadge } from "./GameBadge";

type Props = {
  isLive: boolean;
  sessionActive: boolean;
  currentCar: string;
  currentTrack: string;
  onStart: () => void;
  onEnd: () => void;
  onAnalyze: () => void;
  onDriverFeel: () => void;
  onExportPdf: () => void;
  onOpenPicker: () => void;
  onBack?: () => void;
  onReopen?: () => void;
};

const AnalysisHeader = ({
  isLive,
  sessionActive,
  currentCar,
  currentTrack,
  onStart,
  onEnd,
  onAnalyze,
  onDriverFeel,
  onExportPdf,
  onOpenPicker,
  onBack,
  onReopen,
}: Props) => {
  const { t } = useTranslation();
  const session = useSessionStore((s) => s.session);
  const laps = useSessionStore((s) => s.laps);
  const setups = useSessionStore((s) => s.setups);
  const analyses = useSessionStore((s) => s.analyses);
  const working = useSessionStore((s) => s.working);
  const activeSetupId = useSessionStore((s) => s.activeSetupId);

  const [leaderboardMode, setLeaderboardMode] = useState(
    session?.leaderboard_mode !== 0,
  );
  const [fixedSetup, setFixedSetup] = useState(session?.fixed_setup !== 0);

  useEffect(() => {
    if (!session) return;
    // eslint-disable-next-line @eslint-react/set-state-in-effect
    setLeaderboardMode(session.leaderboard_mode !== 0);
    // eslint-disable-next-line @eslint-react/set-state-in-effect
    setFixedSetup(session.fixed_setup !== 0);
    // Solo al cambio di sessione, non ad ogni aggiornamento dell'oggetto
    // eslint-disable-next-line @eslint-react/exhaustive-deps
  }, [session?.id]);

  const isR3E = session?.game === "r3e";

  // Solo in live con sessione attiva: per una sessione storica o chiusa non c'è
  // un setup "in uso" (activeSetupId arriva solo da session:getCurrent).
  const activeSetupName =
    isLive && sessionActive && activeSetupId != null
      ? (setups.find((row) => row.id === activeSetupId)?.setup.name ??
        `#${activeSetupId}`)
      : null;

  const canAnalyze = !!session && !(isLive && laps.length === 0);
  const showStart = isLive && !sessionActive;
  // An analysis in flight would replace the row and hide the new comment.
  const feelHint = t(
    analyses.length === 0
      ? "header.feelNoAnalysis"
      : working
        ? "header.feelBusy"
        : "header.feelHint",
  );

  const updateFlags = (next: {
    leaderboardMode: boolean;
    fixedSetup: boolean;
  }) => {
    if (!session) return;
    window.electronAPI
      .sessionUpdateFlags({
        sessionId: session.id,
        game: session.game,
        ...next,
      })
      .catch((e: unknown) => {
        console.error("[AnalysisHeader] sessionUpdateFlags failed:", e);
        setLeaderboardMode(session.leaderboard_mode !== 0);
        setFixedSetup(session.fixed_setup !== 0);
        useIPCStore.getState().setAppError(t("header.flagsError"));
      });
  };

  return (
    <section
      aria-label={t("header.aria")}
      className="debriefing-header flex-shrink-0"
    >
      <div className="deb-top">
        <div className="deb-identity">
          {session ? (
            <>
              <span className="deb-car fw-bold">{currentCar}</span>
              <span className="text-muted" aria-hidden="true">
                -
              </span>
              <span className="text-muted">
                {currentTrack} {session.layout_name ?? session.layout}
              </span>
              <GameBadge game={session.game} />
              <Badge bg={sessionActive ? "success" : "secondary"}>
                {sessionActive ? t("header.active") : t("header.closed")}
              </Badge>
            </>
          ) : (
            <span className="text-muted fst-italic">
              {isLive
                ? t("header.noSession", { action: t("header.newSession") })
                : t("header.loading")}
            </span>
          )}
        </div>

        <div className="deb-actions">
          {showStart && (
            <Button size="sm" variant="primary" onClick={onStart}>
              <i className="bi bi-play-fill me-1" aria-hidden />{" "}
              {t("header.newSession")}
            </Button>
          )}
          <Button
            size="sm"
            variant={canAnalyze && !showStart ? "primary" : "secondary"}
            onClick={() => onAnalyze()}
            disabled={!canAnalyze}
            title={t("header.analyzeHint")}
            aria-describedby="analyze-hint"
          >
            <i className="bi bi-graph-up me-1" aria-hidden />{" "}
            {t("header.analyze")}
          </Button>
          <span id="analyze-hint" className="visually-hidden">
            {t("header.analyzeHint")}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={onDriverFeel}
            disabled={!canAnalyze || analyses.length === 0 || !!working}
            title={feelHint}
            aria-describedby="feel-hint"
          >
            <i className="bi bi-chat-square-text me-1" aria-hidden />{" "}
            {t("header.feel")}
          </Button>
          <span id="feel-hint" className="visually-hidden">
            {feelHint}
          </span>
          <div className="deb-actions-secondary">
            {session && (isLive ? sessionActive : true) && (
              <Button size="sm" variant="secondary" onClick={onOpenPicker}>
                <i className="bi bi-gear me-1" aria-hidden />{" "}
                {t("header.manageSetup")}
                {setups.length > 0 && ` (${setups.length})`}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={onExportPdf}
              disabled={!session || analyses.length === 0}
            >
              <i className="bi bi-filetype-pdf me-1" aria-hidden />{" "}
              {t("header.exportPdf")}
            </Button>
            {!isLive && session && !sessionActive && onReopen && (
              <Button size="sm" variant="secondary" onClick={onReopen}>
                <i className="bi bi-arrow-clockwise me-1" aria-hidden />
                {t("header.reopen")}
              </Button>
            )}
            {!isLive && onBack && (
              <Button size="sm" variant="secondary" onClick={onBack}>
                <i className="bi bi-arrow-left me-1" aria-hidden />
                {t("header.back")}
              </Button>
            )}
            {isLive && sessionActive && (
              <Button
                size="sm"
                variant="secondary"
                onClick={onEnd}
                title={t("header.endTitle")}
                aria-label={t("header.endAria")}
              >
                <i className="bi bi-stop-fill me-1" aria-hidden />{" "}
                {t("header.endSession")}
              </Button>
            )}
          </div>
        </div>
      </div>

      {session && (
        <div className="deb-bottom">
          <dl className="deb-metrics">
            <div className="deb-metric">
              <dt>{t("header.laps")}</dt>
              <dd>{laps.length}</dd>
            </div>
            <div className="deb-metric">
              <dt>{t("header.bestLap")}</dt>
              <dd className="deb-time">
                {session.best_lap != null
                  ? formatLapTime(session.best_lap)
                  : "—"}
              </dd>
            </div>
            {activeSetupName && (
              <div className="deb-metric">
                <dt>{t("header.setup")}</dt>
                <dd className="deb-setup">{activeSetupName}</dd>
              </div>
            )}
          </dl>

          {isR3E && (
            <div className="deb-flags">
              <div>
                <Form.Check
                  type="switch"
                  id="leaderboard-mode"
                  label={t("header.leaderboard")}
                  checked={leaderboardMode}
                  aria-describedby="leaderboard-mode-hint"
                  onChange={(e) => {
                    const val = e.target.checked;
                    setLeaderboardMode(val);
                    updateFlags({ leaderboardMode: val, fixedSetup });
                  }}
                />
                <Form.Text id="leaderboard-mode-hint" className="deb-hint">
                  {t("header.leaderboardHint")}
                </Form.Text>
              </div>
              <div>
                <Form.Check
                  type="switch"
                  id="fixed-setup"
                  label={t("header.fixedSetup")}
                  checked={fixedSetup}
                  aria-describedby="fixed-setup-hint"
                  onChange={(e) => {
                    const val = e.target.checked;
                    setFixedSetup(val);
                    updateFlags({ leaderboardMode, fixedSetup: val });
                  }}
                />
                <Form.Text id="fixed-setup-hint" className="deb-hint">
                  {t("header.fixedSetupHint")}
                </Form.Text>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default AnalysisHeader;
