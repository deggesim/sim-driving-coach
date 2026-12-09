import { useState } from "react";
import { Button, Form, Modal, Spinner } from "react-bootstrap";
import { useTranslation } from "react-i18next";
import type { DriverFeel } from "../../shared/types";
import { useSessionStore } from "../store/sessionStore";

type Props = { show: boolean; onClose: () => void };

const GROUPS = [
  { key: "symptom", values: ["under", "over"] },
  { key: "phase", values: ["entry", "mid", "exit"] },
  { key: "speed", values: ["slow", "fast"] },
] as const;

// "Sensazioni di guida": the driver reports a symptom, main picks one setup
// change and saves the answer as a comment of the latest analysis.
export const DriverFeelModal = ({ show, onClose }: Props) => {
  const { t } = useTranslation();
  const driverFeel = useSessionStore((s) => s.driverFeel);
  const [feel, setFeel] = useState<Partial<DriverFeel>>({});
  const [busy, setBusy] = useState(false);
  const { symptom, phase, speed } = feel;
  const complete = !!symptom && !!phase && !!speed;

  const ask = async () => {
    if (!symptom || !phase || !speed) return;
    setBusy(true);
    // finally: a busy modal hides every way out, it must never stay busy.
    try {
      if (await driverFeel({ symptom, phase, speed })) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      show={show}
      onHide={busy ? undefined : onClose}
      onEnter={() => setFeel({})}
      centered
    >
      <Modal.Header closeButton={!busy}>
        <Modal.Title>{t("feel.title")}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {GROUPS.map(({ key, values }) => (
          <fieldset key={key} className="mb-3" disabled={busy}>
            <legend className="fs-6 text-muted">{t(`feel.${key}Label`)}</legend>
            {values.map((v) => (
              <Form.Check
                key={v}
                inline
                type="radio"
                name={`feel-${key}`}
                id={`feel-${key}-${v}`}
                label={t(`feel.${key}.${v}`)}
                checked={feel[key] === v}
                onChange={() => setFeel((f) => ({ ...f, [key]: v }))}
              />
            ))}
          </fieldset>
        ))}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t("feel.cancel")}
        </Button>
        <Button variant="primary" onClick={ask} disabled={busy || !complete}>
          {busy && <Spinner size="sm" className="me-1" aria-hidden />}
          {t("feel.ask")}
        </Button>
      </Modal.Footer>
    </Modal>
  );
};
