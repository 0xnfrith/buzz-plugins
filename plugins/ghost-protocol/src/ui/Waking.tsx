// The waking animation on Desktop: while a hosted personal agent's machine comes up, its tab shows "GHOST PROTOCOL / COMING ONLINE" in the
// brand card's style, a bar that scans and dots that count, then "ONLINE" once the machine reports. CSS only (src/ui/create-styles.ts,
// `.gp-waking`): with reduced motion on, the same card stands still. It writes nothing anywhere.
import { React } from "../react";

export type WakingPhase = "coming" | "online";

export const WAKING_WORDS = {
  title: "GHOST PROTOCOL",
  coming: "COMING ONLINE",
  online: "ONLINE",
  /** What a screen reader hears. */
  label: (phase: WakingPhase) => (phase === "coming" ? "GHOST Protocol is coming online" : "GHOST Protocol is online"),
} as const;

/**
 * Which card the tab shows, if any, for a machine known to be a personal agent's (`product` "personal"; Ripper's, the content machine's and one
 * whose product nobody says get none): coming online while the machine is starting, or for WAKING_MS after this computer started it and before
 * it reports; online once it has reported since that start, within the same span; none otherwise.
 */
export function wakingPhase(product: string | null | undefined, machine: Readonly<{ state: string; lastSeenAt: number | null }> | undefined, since: number | undefined, now: number, spanMs: number): WakingPhase | undefined {
  if (product !== "personal" || machine === undefined) return undefined;
  if (machine.state === "starting") return "coming";
  if (machine.state !== "running" || since === undefined || now - since > spanMs) return undefined;
  return machine.lastSeenAt !== null && machine.lastSeenAt >= since ? "online" : "coming";
}

export function WakingCard({ phase }: { phase: WakingPhase }) {
  return (
    <div className="gp-waking" data-gp="waking" data-phase={phase} role="status" aria-label={WAKING_WORDS.label(phase)}>
      <span className="gp-waking-title" aria-hidden="true">
        {WAKING_WORDS.title}
      </span>
      <span className="gp-waking-line" aria-hidden="true">
        {phase === "coming" ? WAKING_WORDS.coming : WAKING_WORDS.online}
        {phase === "coming" && <span className="gp-waking-dots" />}
      </span>
      <span className="gp-waking-bar" aria-hidden="true">
        <span />
      </span>
    </div>
  );
}
