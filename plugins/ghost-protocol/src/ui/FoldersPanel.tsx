// The agent tab's Edit folders: the folders the agent has now (its own `gp folders`), the same field as Create's, and Save, which makes the
// agent's container again with the new list and its data volume kept (src/gp/editfolders.ts). Shown only once the tab has found the
// container to be this agent's; Save asks the container for the agent's key once more before anything goes.
import type { Host } from "../buzz";
import { startOn } from "../docker";
import { currentFolders, editFolders, type EditResult } from "../gp/editfolders";
import type { Chosen, FolderHost } from "../gp/folders";
import { React } from "../react";
import { FoldersField } from "./FoldersField";

type Props = Readonly<{ slug: string; pubkey: string; onSaved(): void }>;

export function createFoldersPanel(host: Host, fh: FolderHost) {
  return function FoldersPanel({ slug, pubkey, onSaved }: Props) {
    const [now, setNow] = React.useState<readonly Chosen[] | undefined | "unknown">(undefined);
    const [draft, setDraft] = React.useState<readonly Chosen[]>([]);
    const [open, setOpen] = React.useState(false);
    const [saving, setSaving] = React.useState(false);
    const [result, setResult] = React.useState<EditResult | undefined>(undefined);
    const [round, setRound] = React.useState(0);
    React.useEffect(() => {
      const start = startOn(host);
      if (!start) return;
      const abort = new AbortController();
      void currentFolders(start, slug, abort.signal).then((list) => {
        if (abort.signal.aborted) return;
        // What the agent has now was shared already: it needs no second yes to stay.
        const chosen = list?.map((path) => ({ path, yes: true as const }));
        setNow(chosen ?? "unknown");
        setDraft(chosen ?? []);
      });
      return () => abort.abort();
    }, [slug, round]);

    const save = async () => {
      const start = startOn(host);
      if (!start) return;
      setSaving(true);
      setResult(undefined);
      try {
        const r = await editFolders(start, fh, { slug, pubkey, chosen: draft, signal: new AbortController().signal });
        setResult(r);
        if (r.kind === "done") {
          setOpen(false);
          onSaved();
        }
      } finally {
        setSaving(false);
        setRound((n) => n + 1);
      }
    };

    const list = now === undefined ? "…" : now === "unknown" ? "this version of the agent does not say" : now.length === 0 ? "none" : now.map((c) => c.path).join(", ");
    return (
      <section className="gp-create" data-gp="folders-panel">
        <p className="gp-hint" data-gp="folders-now">
          Folders the agent can use: {list}
        </p>
        {!open ? (
          <button type="button" className="gp-button" data-gp="folders-edit" disabled={now === undefined || now === "unknown"} onClick={() => setOpen(true)}>
            Edit folders
          </button>
        ) : (
          <>
            <FoldersField fh={fh} value={draft} onChange={setDraft} disabled={saving} />
            <p className="gp-hint">Save makes the agent's container again with these folders. Its memory, sign-ins and settings stay: they are in its data volume. It restarts, so a turn under way ends.</p>
            <button type="button" className="gp-button" data-gp="folders-save" disabled={saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" className="gp-button" data-gp="folders-cancel" disabled={saving} onClick={() => { setOpen(false); setDraft(now === undefined || now === "unknown" ? [] : now); }}>
              Cancel
            </button>
          </>
        )}
        {result && result.kind !== "done" && (
          <p className="gp-hint" role="alert" data-gp={`folders-${result.kind}`}>
            {result.why}
          </p>
        )}
        {result?.kind === "done" && result.left.length > 0 && (
          <p className="gp-hint" role="status" data-gp="folders-left">
            Not shared: {result.left.join("; ")}
          </p>
        )}
      </section>
    );
  };
}
