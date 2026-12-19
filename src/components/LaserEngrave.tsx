import { useEffect, useRef, useState } from "react";
import { TEXT } from "../intro/content";
import { createEngine } from "../intro/engine";
import s from "./LaserEngrave.module.css";

const REC = typeof location !== "undefined" && new URLSearchParams(location.search).has("rec");

interface LaserEngraveProps {
  onComplete?: () => void;
}

/** Laser engrave: one canvas on a 1920 × 1080 stage, scaled down to fit the window.
 *  Transitions automatically when the engraving completes (no Skip button). */
export function LaserEngrave({ onComplete }: LaserEngraveProps) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(false);

  const finish = () => {
    if (doneRef.current || REC) return;
    doneRef.current = true;
    setLeaving(true);
    window.setTimeout(() => {
      onComplete?.();
    }, 550);
  };

  useEffect(() => {
    if (!stage.current || !canvas.current) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const e = createEngine(
      { stage: stage.current, canvas: canvas.current },
      { rec: REC, reduced, onFinish: REC ? undefined : finish }
    );
    // Respect reduced motion while still advancing automatically without a Skip button
    let reducedTimer: number | undefined;
    if (reduced && !REC) {
      reducedTimer = window.setTimeout(finish, 1800);
    }
    return () => {
      if (reducedTimer !== undefined) window.clearTimeout(reducedTimer);
      e.dispose();
    };
  }, []);

  return (
    <div className={`${s.overlay} ${leaving ? s.leaving : ""}`}>
      <div className={s.stage} ref={stage} role="img" aria-label={TEXT.scene}>
        <canvas className={s.canvas} ref={canvas} />
      </div>
    </div>
  );
}
