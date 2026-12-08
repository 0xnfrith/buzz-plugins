// "Folders the agent can use": Desktop, Documents and Downloads to tick, Add folder… (the system's folder picker), and the folders chosen so
// far with Remove. Nothing is shared unless chosen. Each pick is resolved by Buzz and checked by the rule (src/gp/folders.ts) at once: a
// refusal is shown with its reason, and a pick that needs care is shown with the reason and is added only after "Share anyway". Create's
// form and the agent tab's Edit folders both use it.
import { checkFolder, type Chosen, type FolderHost, type Known, type Os } from "../gp/folders";
import { React } from "../react";

type Props = Readonly<{ fh: FolderHost; value: readonly Chosen[]; onChange(next: Chosen[]): void; disabled?: boolean }>;

type Pending = Readonly<{ path: string; why: string }>;

export const FOLDERS_HELP = "Nothing is shared unless you choose it. The agent can read and change everything inside a folder you share, folders inside it too.";

export function FoldersField({ fh, value, onChange, disabled = false }: Props) {
  const [where, setWhere] = React.useState<{ os: Os; home: string; known: Known } | undefined>(undefined);
  const [pending, setPending] = React.useState<Pending | undefined>(undefined);
  const [problem, setProblem] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void Promise.all([fh.os(), fh.home(), fh.known()]).then(async ([os, home, known]) => {
      // Each known folder as Buzz resolves it (OneDrive's, a link): the box is ticked when that path is chosen.
      const resolved: Record<string, string> = {};
      for (const [k, v] of Object.entries(known)) {
        const r = v ? await fh.resolve(v) : undefined;
        if (r) resolved[k] = r;
      }
      if (live) setWhere({ os, home, known: resolved });
    });
    return () => {
      live = false;
    };
  }, [fh]);

  const has = (path: string) => value.some((c) => c.path === path);
  const without = (path: string) => value.filter((c) => c.path !== path);

  /** Checks one path the person chose, and adds it, asks for the yes, or says why not. */
  const offer = async (raw: string) => {
    setProblem("");
    setPending(undefined);
    if (!where) return;
    const resolved = await fh.resolve(raw);
    if (resolved === undefined) {
      setProblem(`${raw} is not a folder on this computer.`);
      return;
    }
    const r = checkFolder(where.os, where.home, resolved, false);
    if (r.state === "refused") setProblem(`${r.path} can't be shared: ${r.why}.`);
    else if (r.state === "needs-yes") setPending({ path: r.path, why: r.why });
    else if (!has(r.folder.host)) onChange([...value, { path: r.folder.host }]);
  };

  const pick = async () => {
    setBusy(true);
    try {
      const chosen = await fh.pick();
      if (chosen !== undefined) await offer(chosen);
    } finally {
      setBusy(false);
    }
  };

  const mirrorOf = (path: string): string => {
    if (!where) return "";
    const r = checkFolder(where.os, where.home, path, true);
    return r.state === "ok" ? r.folder.mirror : "";
  };

  return (
    <fieldset className="gp-create-group" disabled={disabled || busy} data-gp="folders">
      <legend>Folders the agent can use</legend>
      <p className="gp-hint">{FOLDERS_HELP}</p>
      {where === undefined ? (
        <p className="gp-hint" role="status">
          Looking at this computer's folders…
        </p>
      ) : (
        <>
          {(["Desktop", "Documents", "Downloads"] as const).map((k) => {
            const path = where.known[k];
            if (path === undefined) return null;
            return (
              <label className="gp-choice" key={k}>
                <input type="checkbox" data-gp={`folder-${k}`} checked={has(path)} onChange={(event) => (event.target.checked ? void offer(path) : onChange(without(path)))} />
                <span>{k}</span>
              </label>
            );
          })}
          <ul className="gp-folders" aria-label="Shared folders">
            {value
              .filter((c) => !Object.values(where.known).includes(c.path))
              .map((c) => (
                <li key={c.path} data-gp="folder">
                  <span>{c.path}</span>
                  <button type="button" className="gp-button" data-gp="folder-remove" onClick={() => onChange(without(c.path))}>
                    Remove
                  </button>
                </li>
              ))}
          </ul>
          <button type="button" className="gp-button" data-gp="folder-add" onClick={() => void pick()}>
            Add folder…
          </button>
          {value.length > 0 && (
            <p className="gp-hint gp-detail" data-gp="folder-mirrors">
              {value.map((c) => `${c.path} → ${mirrorOf(c.path)}`).join("; ")}
            </p>
          )}
          {pending && (
            <div role="alert" data-gp="folder-warning">
              <p className="gp-hint">
                Share {pending.path}? Careful: {pending.why}.
              </p>
              <button
                type="button"
                className="gp-button"
                data-gp="folder-yes"
                onClick={() => {
                  if (!has(pending.path)) onChange([...value, { path: pending.path, yes: true }]);
                  setPending(undefined);
                }}
              >
                Share anyway
              </button>
              <button type="button" className="gp-button" data-gp="folder-no" onClick={() => setPending(undefined)}>
                Don't share
              </button>
            </div>
          )}
          {problem !== "" && (
            <p className="gp-hint" role="alert" data-gp="folder-problem">
              {problem}
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}
