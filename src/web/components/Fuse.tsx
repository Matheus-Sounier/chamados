import { useLayoutEffect, useRef } from "react";
import { gsap, reducedMotion } from "../motion";
import { fmtDuration } from "../format";

/**
 * The waiting "fuse": business time elapsed toward the priority threshold.
 * Fills smoothly as time passes and turns amber once the threshold is reached.
 */
export function Fuse({ waitingMs, thresholdMs, compact }: { waitingMs: number; thresholdMs: number; compact?: boolean }) {
  const fill = useRef<HTMLDivElement>(null);
  const ratio = Math.min(waitingMs / thresholdMs, 1);
  const burnt = waitingMs >= thresholdMs;

  useLayoutEffect(() => {
    if (!fill.current) return;
    if (reducedMotion()) gsap.set(fill.current, { width: `${ratio * 100}%` });
    else gsap.to(fill.current, { width: `${ratio * 100}%`, duration: 0.9, ease: "power2.out", overwrite: true });
  }, [ratio]);

  const remaining = thresholdMs - waitingMs;
  const label = burnt ? `Esperando há ${fmtDuration(waitingMs)}` : `${fmtDuration(waitingMs)} de espera`;
  return (
    <div className={`fuse${burnt ? " is-burnt" : ""}`} title={burnt ? undefined : `Vira prioridade em ${fmtDuration(remaining)} úteis`}>
      <div
        className="fuse-track"
        role="meter"
        aria-label="Tempo de espera até a prioridade"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
      >
        <div className="fuse-fill" ref={fill} />
      </div>
      {!compact && <span className="fuse-label">{label}</span>}
    </div>
  );
}
