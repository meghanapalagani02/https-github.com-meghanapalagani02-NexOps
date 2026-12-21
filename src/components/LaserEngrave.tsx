import { useCallback, useEffect, useRef, useState } from "react";
import { TEXT } from "../intro/content";
import { createEngine } from "../intro/engine";
import s from "./LaserEngrave.module.css";

const REC = typeof location !== "undefined" && new URLSearchParams(location.search).has("rec");
const INTRO_SAFETY_TIMEOUT_MS = 15000;
const EXIT_TRANSITION_MS = 550;

interface LaserEngraveProps {
  onComplete?: () => void;
}

/** Laser engrave: one canvas on a 1920 × 1080 stage, scaled down to fit the window.
 *  Transitions automatically when the engraving completes, with a safety timeout and
 *  an accessible fallback if animation initialization fails or canvas is unavailable. */
export function LaserEngrave({ onComplete }: LaserEngraveProps) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [leaving, setLeaving] = useState(false);
  const [fallbackActive, setFallbackActive] = useState(false);
  const doneRef = useRef(false);
  const exitTimerRef = useRef<number | undefined>(undefined);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const finish = useCallback(() => {
    if (doneRef.current || REC) return;
    doneRef.current = true;
    setLeaving(true);
    exitTimerRef.current = window.setTimeout(() => {
      onCompleteRef.current?.();
    }, EXIT_TRANSITION_MS);
  }, []);

  useEffect(() => {
    if (!stage.current || !canvas.current) {
      if (!REC) {
        setFallbackActive(true);
        const t = window.setTimeout(finish, 1800);
        return () => window.clearTimeout(t);
      }
      return undefined;
    }

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let engine: { dispose: () => void } | null = null;
    let reducedTimer: number | undefined;
    let fallbackTimer: number | undefined;
    let safetyTimer: number | undefined;

    const handleFailure = () => {
      if (REC) return;
      setFallbackActive(true);
      if (fallbackTimer === undefined) {
        fallbackTimer = window.setTimeout(finish, 1800);
      }
    };

    try {
      engine = createEngine(
        { stage: stage.current, canvas: canvas.current },
        {
          rec: REC,
          reduced,
          onFinish: REC ? undefined : finish,
          onError: handleFailure,
        }
      );
    } catch {
      handleFailure();
    }

    if (!REC) {
      if (reduced) {
        reducedTimer = window.setTimeout(finish, 1800);
      } else {
        // Guarantees the intro advances to Firebase authentication even if rAF is throttled
        safetyTimer = window.setTimeout(finish, INTRO_SAFETY_TIMEOUT_MS);
      }
    }

    return () => {
      if (reducedTimer !== undefined) window.clearTimeout(reducedTimer);
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
      if (safetyTimer !== undefined) window.clearTimeout(safetyTimer);
      if (exitTimerRef.current !== undefined) window.clearTimeout(exitTimerRef.current);
      engine?.dispose();
    };
  }, [finish]);

  if (fallbackActive) {
    return (
      <div
        className={`${s.overlay} ${leaving ? s.leaving : ""}`}
        role="region"
        aria-label="NEXOPS – Intelligent DevOps Risk & Memory Platform"
      >
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#0a0a0a] px-6 text-center text-white">
          <p className="font-[var(--mono)] text-xs uppercase tracking-[0.22em] text-[#C8321E]">
            Analyze • Remember • Prevent
          </p>
          <h1 className="mt-3 font-[var(--display)] text-4xl font-extrabold uppercase tracking-tight">
            NEXOPS
          </h1>
          <p className="mt-2 max-w-md text-sm text-neutral-300">
            Intelligent DevOps Risk &amp; Memory Platform
          </p>
          {!REC && (
            <button
              type="button"
              onClick={finish}
              className="mt-6 border border-white/40 px-5 py-2 font-[var(--mono)] text-xs uppercase tracking-widest text-white transition hover:border-[#C8321E] hover:bg-[#C8321E]"
            >
              Continue to Sign In →
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`${s.overlay} ${leaving ? s.leaving : ""}`}>
      <div className={s.stage} ref={stage} role="img" aria-label={TEXT.scene}>
        <canvas className={s.canvas} ref={canvas} />
      </div>
    </div>
  );
}
