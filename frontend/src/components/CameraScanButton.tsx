"use client";

import { Camera, Flashlight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cameraAvailable, cameraErrorText, cameraPanel, primeAudio, scanFeedback, startCameraScan, type CameraSession } from "@/lib/camera-scan";

/**
 * Кнопка «камера» в поле поиска: открывает окно со встроенным сканером штрихкодов.
 * Каждый считанный код уходит в onCode — тот же обработчик, что у ручного сканера,
 * поэтому можно сканировать подряд. Окно занимает верх экрана: список и корзина видны под ним.
 */
export default function CameraScanButton({
  onCode,
  label = "Сканировать камерой",
  single = false,
}: {
  onCode: (code: string) => void;
  label?: string;
  /** Закрыть камеру после первого кода (поиск), а не сканировать подряд. */
  single?: boolean;
}) {
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => setSupported(cameraAvailable()), []);
  if (!supported) return null;

  return (
    <>
      <button
        type="button"
        className="cam-btn"
        aria-label={label}
        title={label}
        onClick={() => {
          primeAudio();
          setOpen(true);
        }}
      >
        <Camera aria-hidden />
      </button>
      {open &&
        createPortal(
          <CameraPanel
            onCode={(c) => {
              if (single) setOpen(false);
              onCode(c);
            }}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

function CameraPanel({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const cb = useRef(onCode);
  cb.current = onCode;
  const close = useRef(onClose);
  close.current = onClose;
  const [state, setState] = useState<"starting" | "ready" | "error">("starting");
  const [error, setError] = useState("");
  const [last, setLast] = useState<{ code: string; n: number } | null>(null);
  const [torch, setTorch] = useState<{ set: (on: boolean) => Promise<void>; on: boolean } | null>(null);
  const [hit, setHit] = useState(false);
  const hitTimer = useRef(0);

  useEffect(() => {
    let session: CameraSession | null = null;
    let cancelled = false;
    let lastCode = "";
    let lastAt = 0;
    let lastSeen = 0;
    cameraPanel.set(true);
    document.body.classList.add("camscan-open");
    (document.activeElement as HTMLElement | null)?.blur();

    startCameraScan(video.current!, (code) => {
      const now = Date.now();
      // Камера видит код в каждом кадре: тот же код засчитывается снова, только если он
      // пропадал из кадра хотя бы на 0,8 с (убрали товар и поднесли ещё раз). Разные коды — не чаще 0,5 с.
      const sameStillInView = code === lastCode && now - lastSeen < 800;
      if (code === lastCode) lastSeen = now;
      if (sameStillInView || now - lastAt < 500) return;
      lastCode = code;
      lastAt = now;
      lastSeen = now;
      scanFeedback();
      setHit(true);
      clearTimeout(hitTimer.current);
      hitTimer.current = window.setTimeout(() => setHit(false), 350);
      setLast((l) => ({ code, n: l?.code === code ? l.n + 1 : 1 }));
      cb.current(code);
    })
      .then((s) => {
        if (cancelled) return s.stop();
        session = s;
        setState("ready");
        if (s.torch) setTorch({ set: s.torch, on: false });
      })
      .catch((e) => {
        if (cancelled) return;
        setError(cameraErrorText(e));
        setState("error");
      });

    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      cancelled = true;
      cameraPanel.set(false);
      document.body.classList.remove("camscan-open");
      session?.stop();
      window.removeEventListener("keydown", onKey);
      clearTimeout(hitTimer.current);
    };
  }, []);

  async function toggleTorch() {
    if (!torch) return;
    try {
      await torch.set(!torch.on);
      setTorch({ ...torch, on: !torch.on });
    } catch {
      setTorch(null);
    }
  }

  return (
    <div className="camscan" role="dialog" aria-label="Сканирование камерой">
      <div className={`camscan-view${hit ? " is-hit" : ""}`}>
        <video ref={video} playsInline muted />
        {state === "ready" && <div className="camscan-frame" aria-hidden />}
        {state === "starting" && <p className="camscan-msg">Включаем камеру…</p>}
        {state === "error" && <p className="camscan-msg camscan-error">{error}</p>}
      </div>
      <div className="camscan-bar">
        <p className="camscan-status" aria-live="polite">
          {last ? (
            <>
              Считано <span className="num">{last.code}</span>
              {last.n > 1 && <span className="num"> ×{last.n}</span>}
            </>
          ) : state === "ready" ? (
            "Наведите камеру на штрихкод"
          ) : (
            " "
          )}
        </p>
        {torch && (
          <button type="button" className={`btn btn-ghost btn-sm${torch.on ? " is-on" : ""}`} onClick={toggleTorch} aria-pressed={torch.on}>
            <Flashlight /> Свет
          </button>
        )}
        <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
          <X /> Готово
        </button>
      </div>
    </div>
  );
}
