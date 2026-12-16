// The create form's styles, added to <head> with the page's (src/index.tsx). The form sits in Buzz's dialog, not in the page's `.gp-root`,
// so it carries its own tokens: the host's theme tokens with a fallback each, and no colour of its own.
export const CREATE_CSS = /* css */ `
.gp-create {
  --gp-ink: var(--text-standard, #e9eef4);
  --gp-muted: var(--text-metadata, #8290a0);
  --gp-line: var(--border-standard, #2b333d);
  --gp-focus: var(--border-focus, var(--accent-9, #4f9cf9));
  --gp-hover: var(--affordance-row-hover, rgba(128, 140, 160, 0.14));
  display: flex; flex-direction: column; gap: 10px; min-width: 0; color: var(--gp-ink); font-size: 13px; line-height: 1.45;
}
.gp-root.gp-in-tab { height: auto; background: transparent; gap: 14px; padding: 0 0 16px; }
.gp-in-tab .gp-create { padding: 18px 20px; border: 1px solid var(--gp-line); border-radius: 4px; background: var(--gp-card, transparent); }
.gp-create *, .gp-create *::before, .gp-create *::after { box-sizing: border-box; }
.gp-create :focus-visible { outline: 2px solid var(--gp-focus); outline-offset: 2px; }
.gp-create-group { margin: 0; padding: 10px 0 0; border: 0; border-top: 1px solid var(--gp-line); min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.gp-create-group legend { padding: 0 6px 0 0; font-weight: 600; }
.gp-create-fields { display: flex; flex-direction: column; gap: 6px; }
.gp-choice { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.gp-choice[aria-disabled="true"] { opacity: 0.6; cursor: default; }
.gp-hint { margin: 0; color: var(--gp-muted); overflow-wrap: anywhere; }
.gp-choice + .gp-detail { margin: -2px 0 4px 24px; font-size: 12px; }
.gp-question { margin: 0; font-weight: 500; overflow-wrap: anywhere; }
.gp-input { width: 100%; min-width: 0; height: 30px; padding: 0 8px; border: 1px solid var(--gp-line); border-radius: 4px; background: transparent; color: inherit; font: inherit; }
.gp-create code { font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
.gp-steps { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.gp-step { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.gp-step[data-state="waiting"], .gp-step[data-state="skipped"] { color: var(--gp-muted); }
.gp-mark { width: 1.2em; text-align: center; flex: none; }
.gp-step-state, .gp-step-note { color: var(--gp-muted); font-size: 12px; overflow-wrap: anywhere; min-width: 0; }
.gp-login, .gp-refused { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--gp-line); border-radius: 4px; }
.gp-address { margin: 0; overflow-wrap: anywhere; }
.gp-guide { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.gp-guide a { color: inherit; text-decoration: underline; }
.gp-way { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding-top: 12px; border-top: 1px solid var(--gp-line); }
.gp-way h4 { margin: 0; font-size: 13px; font-weight: 600; }
.gp-way ol { margin: 0; padding-left: 20px; list-style: decimal outside; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.gp-way li { min-width: 0; }
.gp-way li > * + * { margin-top: 6px; }
.gp-way p { margin: 0; overflow-wrap: anywhere; }
.gp-os { color: var(--gp-muted); font-size: 12px; }
.gp-refusal { display: flex; flex-direction: column; gap: 4px; }
.gp-way .gp-input { max-width: 100%; }
.gp-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.gp-create .gp-button { display: inline-flex; align-items: center; height: 28px; padding: 0 12px; border: 1px solid var(--gp-line); border-radius: 4px;
  background: transparent; color: var(--gp-ink); font: inherit; font-weight: 500; cursor: pointer; }
.gp-create .gp-button:hover:not(:disabled) { background: var(--gp-hover); }
.gp-create .gp-button:disabled { opacity: 0.5; cursor: default; }
.gp-create a.gp-button { text-decoration: none; }
.gp-grow { flex: 1 1 220px; }
.gp-select { width: auto; flex: none; }
.gp-problem { color: var(--text-danger, var(--gp-ink)); }
.gp-section-title { margin: 0; font-size: 13px; font-weight: 600; }
.gp-subtitle { margin: 6px 0 0; font-size: 12px; font-weight: 600; color: var(--gp-muted); }
.gp-files { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.gp-file { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-width: 0; }
.gp-file-name { overflow-wrap: anywhere; min-width: 0; }

/* The create form's own card, in the product's brand (its design system's colours and type, copied, and its wordmark as it is): a dark card in
   either theme, so it reads the same in Buzz's light and dark modes. Buzz's own harness control stays outside it, on Buzz's surface. Fonts are
   named, never fetched: a computer without Chakra Petch or Share Tech Mono shows the next font of each stack. */
.gp-brand-card {
  --mt-void: #06060a; --mt-surface: #0a0a0f; --mt-gun: #12161c; --mt-rule: #1e242c; --mt-rule-2: #2b333d;
  --mt-fg: #e9eef4; --mt-fg-2: #a7b2be; --mt-fg-3: #8290a0;
  --mt-cyan: #00d4ff; --mt-cyan-bright: #4aeaff; --mt-cyan-wash: rgba(0, 212, 255, 0.07); --mt-cyan-line: rgba(0, 212, 255, 0.32); --mt-bad: #ff6b5e;
  --mt-display: "Chakra Petch", "Segoe UI", Helvetica, sans-serif;
  --mt-mono: "Share Tech Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --gp-ink: var(--mt-fg); --gp-muted: var(--mt-fg-2); --gp-line: var(--mt-rule-2); --gp-focus: var(--mt-cyan); --gp-hover: var(--mt-cyan-wash);
  display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 16px 18px 18px; border: 1px solid var(--mt-rule); border-radius: 4px;
  background: var(--mt-void); color: var(--mt-fg);
}
.gp-brand-card .gp-brand { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; padding-bottom: 12px; border-bottom: 1px solid var(--mt-cyan-line); }
.gp-brand-card .gp-wordmark { display: block; line-height: 0; }
.gp-brand-card .gp-wordmark svg { display: block; height: 18px; width: auto; max-width: 100%; }
.gp-brand-card .gp-brand-line { font-family: var(--mt-mono); font-size: 11px; letter-spacing: 0.16em; color: var(--mt-cyan); }
.gp-brand-card .gp-create-group { padding-top: 12px; border-top-color: var(--mt-rule); gap: 8px; }
.gp-brand-card .gp-create-group legend { font-family: var(--mt-mono); font-weight: 400; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--mt-fg-3); padding-bottom: 2px; }
.gp-brand-card .gp-question { font-family: var(--mt-display); font-weight: 600; letter-spacing: 0.01em; }
.gp-brand-card .gp-choice { padding: 8px 10px; border: 1px solid var(--mt-rule); border-radius: 3px; background: var(--mt-surface); transition: border-color 120ms ease, background-color 120ms ease; }
.gp-brand-card .gp-choice:hover { border-color: var(--mt-cyan-line); }
.gp-brand-card .gp-choice:has(input:checked) { border-color: var(--mt-cyan); background: var(--mt-cyan-wash); }
.gp-brand-card .gp-choice:has(input:checked) > span { color: var(--mt-fg); }
.gp-brand-card .gp-choice > span { font-family: var(--mt-display); font-weight: 500; letter-spacing: 0.02em; }
.gp-brand-card .gp-choice + .gp-detail { margin: -4px 0 4px 12px; color: var(--mt-fg-2); }
.gp-brand-card input[type="radio"], .gp-brand-card input[type="checkbox"] { accent-color: var(--mt-cyan); }
.gp-brand-card .gp-input { height: 32px; background: var(--mt-gun); border-color: var(--mt-rule-2); color: var(--mt-fg); font-family: var(--mt-mono); }
.gp-brand-card .gp-input:focus { border-color: var(--mt-cyan); outline: none; box-shadow: 0 0 0 1px var(--mt-cyan-line); }
.gp-brand-card .gp-button { border-color: var(--mt-cyan-line); color: var(--mt-cyan-bright); font-family: var(--mt-display); font-weight: 600; letter-spacing: 0.04em; }
.gp-brand-card .gp-button:hover:not(:disabled) { background: var(--mt-cyan-wash); border-color: var(--mt-cyan); }
.gp-brand-card a { color: var(--mt-cyan); }
.gp-brand-card code { color: var(--mt-cyan-bright); font-family: var(--mt-mono); }
.gp-brand-card .gp-problem { color: var(--mt-bad); }
.gp-brand-card .gp-login, .gp-brand-card .gp-refused { border-color: var(--mt-rule-2); background: var(--mt-surface); }
@media (prefers-reduced-motion: reduce) { .gp-brand-card .gp-choice { transition: none; } }
/* The waking animation (src/ui/Waking.tsx): the brand card's colours and type, a bar that scans and dots that count while the machine comes
   up, a steady glow once it is online. With reduced motion on, nothing moves: the bar is whole and the dots are still. */
.gp-waking {
  --mt-void: #06060a; --mt-rule: #1e242c; --mt-fg: #e9eef4; --mt-cyan: #00d4ff; --mt-cyan-line: rgba(0, 212, 255, 0.32);
  --mt-display: "Chakra Petch", "Segoe UI", Helvetica, sans-serif;
  --mt-mono: "Share Tech Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 14px 18px; border: 1px solid var(--mt-rule); border-radius: 4px;
  background: var(--mt-void); color: var(--mt-fg);
}
.gp-waking-title { font-family: var(--mt-display); font-weight: 600; font-size: 18px; letter-spacing: 0.08em; color: var(--mt-cyan); }
.gp-waking-line { font-family: var(--mt-mono); font-size: 12px; letter-spacing: 0.16em; }
.gp-waking-dots::after { content: ""; display: inline-block; width: 3ch; text-align: left; animation: gp-waking-dots 1.2s steps(4, end) infinite; }
.gp-waking-bar { position: relative; display: block; height: 3px; overflow: hidden; background: var(--mt-rule); }
.gp-waking-bar > span { position: absolute; top: 0; bottom: 0; left: 0; width: 18%; background: var(--mt-cyan); animation: gp-waking-scan 1.3s ease-in-out infinite alternate; }
.gp-waking[data-phase="online"] .gp-waking-bar > span { width: 100%; animation: gp-waking-glow 1.6s ease-in-out infinite alternate; }
@keyframes gp-waking-scan { from { left: 0; } to { left: 82%; } }
@keyframes gp-waking-glow { from { opacity: 1; } to { opacity: 0.6; } }
@keyframes gp-waking-dots { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75% { content: "..."; } }
@media (prefers-reduced-motion: reduce) {
  .gp-waking-bar > span, .gp-waking[data-phase="online"] .gp-waking-bar > span { animation: none; width: 100%; left: 0; opacity: 1; }
  .gp-waking-dots::after { animation: none; content: "..."; }
}
`;
