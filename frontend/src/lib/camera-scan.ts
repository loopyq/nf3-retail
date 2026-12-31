"use client";

// Распознавание штрихкодов камерой телефона.
// Chrome на Android умеет сам (BarcodeDetector) — быстро и без лишнего кода;
// Safari на iPhone и остальные — через @zxing/browser, он подгружается только при первом открытии камеры.

export type CameraSession = { stop: () => void; torch: ((on: boolean) => Promise<void>) | null };

const NATIVE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"];

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

async function nativeDetector(): Promise<Detector | null> {
  const BD = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> } })
    .BarcodeDetector;
  if (!BD) return null;
  try {
    const supported = await BD.getSupportedFormats();
    const formats = NATIVE_FORMATS.filter((f) => supported.includes(f));
    return formats.includes("ean_13") ? new BD({ formats }) : null;
  } catch {
    return null;
  }
}

let panelOpen = false;
/** Пока открыта камера, поле поиска не забирает фокус — иначе на телефоне выезжает клавиатура. */
export const cameraPanel = {
  get open() {
    return panelOpen;
  },
  set(v: boolean) {
    panelOpen = v;
  },
};

export function cameraAvailable() {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
}

export function cameraErrorText(e: unknown) {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Нет доступа к камере. Разрешите камеру для example.org в настройках браузера и откройте сканер снова.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "Камера не найдена на этом устройстве.";
  if (name === "NotReadableError") return "Камера занята другим приложением. Закройте его и попробуйте снова.";
  return "Не удалось включить камеру.";
}

export async function startCameraScan(video: HTMLVideoElement, onCode: (code: string) => void): Promise<CameraSession> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  const track = stream.getVideoTracks()[0];
  // непрерывная автофокусировка, где браузер её поддерживает
  track.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
  video.setAttribute("playsinline", "true");
  video.muted = true;

  let stopped = false;
  let stopDecoder = () => {};

  const native = await nativeDetector();
  if (native) {
    video.srcObject = stream;
    await video.play().catch(() => {});
    let timer = 0;
    const tick = async () => {
      if (stopped) return;
      if (video.readyState >= 2) {
        try {
          const found = await native.detect(video);
          if (found[0]?.rawValue) onCode(found[0].rawValue.trim());
        } catch {
          /* кадр не готов — пробуем следующий */
        }
      }
      timer = window.setTimeout(tick, 120);
    };
    tick();
    stopDecoder = () => clearTimeout(timer);
  } else {
    const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import("@zxing/browser"), import("@zxing/library")]);
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.ITF,
    ]);
    const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 100 });
    // decodeFromStream сам подключает поток к <video> и дожидается воспроизведения
    const controls = await reader.decodeFromStream(stream, video, (result) => {
      if (result && !stopped) onCode(result.getText().trim());
    });
    stopDecoder = () => controls.stop();
  }

  const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
  return {
    stop() {
      stopped = true;
      stopDecoder();
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
    torch: caps.torch ? (on) => track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }) : null,
  };
}

let audio: AudioContext | null = null;

/** Вызвать по нажатию кнопки: iPhone разрешает звук только после жеста пользователя. */
export function primeAudio() {
  try {
    audio ??= new AudioContext();
    audio.resume();
  } catch {
    /* без звука */
  }
}

/** Короткий сигнал и вибрация — как у ручного сканера. */
export function scanFeedback(ok = true) {
  try {
    navigator.vibrate?.(ok ? 50 : [40, 60, 40]);
    audio ??= new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = ok ? 1760 : 440;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + (ok ? 0.07 : 0.18));
  } catch {
    /* звук не обязателен */
  }
}
