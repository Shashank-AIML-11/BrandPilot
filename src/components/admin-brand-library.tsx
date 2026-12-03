import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Trash2, Play } from "lucide-react";
import { getBrandLibrary, deleteLibraryItem, backfillRawPhotos } from "@/lib/admin.functions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

type Item = {
  id: string; kind: string; source: string | null; prompt: string | null; tags: string[] | null; author: string | null; source_url: string | null;
  storage_path: string; used_count: number | null; last_used_at: string | null; created_at: string; duration_s: number | null; url: string | null;
};

const KINDS: Array<{ id: "all" | "photo" | "broll" | "art" | "video"; label: string }> = [
  { id: "all", label: "Everything" }, { id: "photo", label: "Photos" }, { id: "broll", label: "Clips (footage)" }, { id: "art", label: "Artwork" }, { id: "video", label: "Finished videos" },
];
const sourceLabel = (s: string | null) => (s === "pixabay" ? "Pixabay" : s === "pexels" ? "Pexels" : s === "veo" ? "Veo (AI)" : "Generated / own");
const kindLabel = (k: string) => (k === "broll" ? "Clip" : k === "photo" ? "Photo" : k === "video" ? "Video" : "Art");

/** Admin: pick a brand and see every photo and clip stored for it, with a preview and the search phrase that found each one. */
export function AdminBrandLibrary() {
  const load = useServerFn(getBrandLibrary);
  const remove = useServerFn(deleteLibraryItem);
  const backfill = useServerFn(backfillRawPhotos);
  const [filling, setFilling] = useState("");
  const qc = useQueryClient();
  const [brandId, setBrandId] = useState("");
  const [kind, setKind] = useState<"all" | "photo" | "broll" | "art" | "video">("all");
  const [open, setOpen] = useState<Item | null>(null);
  const { data, isFetching } = useQuery({ queryKey: ["admin-brand-library", brandId, kind], queryFn: () => load({ data: { brandId: brandId || null, kind } }) });
  if (!data) return <Loader2 className="h-4 w-4 animate-spin" />;
  const items: Item[] = data.items;
  const chosen = data.brands.find((b) => b.id === brandId);
  const count = (k: string) => chosen?.counts[k] ?? 0;
  const isVideo = (i: Item) => i.kind === "broll" || i.kind === "video";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <select className="h-9 rounded-md border bg-background px-3 text-sm" value={brandId} onChange={(e) => setBrandId(e.target.value)} aria-label="Brand">
          <option value="">Choose a brand</option>
          {data.brands.map((b) => {
            const total = Object.values(b.counts).reduce((t, n) => t + n, 0);
            return <option key={b.id} value={b.id}>{b.name} ({total})</option>;
          })}
        </select>
        <select className="h-9 rounded-md border bg-background px-3 text-sm" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Type">
          {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
        {isFetching && <Loader2 className="h-4 w-4 animate-spin" />}
        {brandId && (
          <Button variant="outline" size="sm" disabled={Boolean(filling)} onClick={async () => {
            let total = 0;
            try {
              for (let round = 0; round < 30; round += 1) {
                setFilling(`Saving earlier photos (${total} added)...`);
                const r = await backfill({ data: { brandId } });
                total += r.copied;
                if (!r.remaining || !r.copied) break;
              }
              setFilling(`Done: ${total} earlier photos added to the library.`);
            } catch (e) {
              setFilling(`Stopped after ${total}: ${e instanceof Error ? e.message : "error"}`);
            }
            qc.invalidateQueries({ queryKey: ["admin-brand-library"] });
          }}>{filling && filling.startsWith("Saving") ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}Save earlier photos to library</Button>
        )}
        {filling && <span className="text-sm text-muted-foreground">{filling}</span>}
        {chosen && <span className="text-sm text-muted-foreground">{count("photo")} photos, {count("broll")} clips, {count("art")} artwork, {count("video")} finished videos stored. Showing the newest 300.</span>}
      </div>
      {!brandId && <p className="text-sm text-muted-foreground">Choose a brand to see its stored photos and clips. These are reused for that brand's content before any new search or AI image or clip is paid for.</p>}
      {brandId && !items.length && !isFetching && <p className="text-sm text-muted-foreground">Nothing stored for this brand yet. Save the Brand Profile to collect its library.</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {items.map((i) => (
          <button key={i.id} type="button" onClick={() => setOpen(i)} className="surface group overflow-hidden rounded-lg text-left">
            <div className="relative aspect-[3/4] w-full bg-muted">
              {i.url ? (isVideo(i)
                ? <video src={`${i.url}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
                : <img src={i.url} alt={i.prompt ?? ""} loading="lazy" className="h-full w-full object-cover" />) : null}
              {isVideo(i) && <span className="absolute bottom-2 right-2 rounded-full bg-black/60 p-1.5 text-white"><Play className="h-3.5 w-3.5" /></span>}
              <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">{kindLabel(i.kind)} · {sourceLabel(i.source)}</span>
            </div>
            <div className="space-y-0.5 p-2">
              <div className="truncate text-xs font-medium">{i.prompt || "No search phrase"}</div>
              <div className="text-[11px] text-muted-foreground">Used {i.used_count ?? 0}x{i.duration_s ? ` · ${Math.round(Number(i.duration_s))}s` : ""}</div>
            </div>
          </button>
        ))}
      </div>
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-w-2xl">
          {open && (
            <>
              <DialogHeader><DialogTitle>{kindLabel(open.kind)} · {sourceLabel(open.source)}</DialogTitle></DialogHeader>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,260px)_1fr]">
                <div className="overflow-hidden rounded-lg bg-muted">
                  {open.url ? (isVideo(open)
                    ? <video src={open.url} controls autoPlay muted loop playsInline className="max-h-[70vh] w-full" />
                    : <img src={open.url} alt={open.prompt ?? ""} className="max-h-[70vh] w-full object-contain" />) : <p className="p-6 text-sm">File not found in storage.</p>}
                </div>
                <div className="space-y-2 text-sm">
                  <div><span className="text-muted-foreground">Search phrase: </span>{open.prompt || "-"}</div>
                  <div><span className="text-muted-foreground">Tags: </span>{(open.tags ?? []).join(", ") || "-"}</div>
                  {open.author && <div><span className="text-muted-foreground">By: </span>{open.author}</div>}
                  {open.source_url && <div className="break-all"><a className="text-primary underline" href={open.source_url} target="_blank" rel="noreferrer">Original page</a></div>}
                  <div><span className="text-muted-foreground">Used: </span>{open.used_count ?? 0} times{open.last_used_at && new Date(open.last_used_at).getFullYear() > 2001 ? `, last ${new Date(open.last_used_at).toLocaleDateString("en-IN")}` : ""}</div>
                  <div className="break-all text-xs text-muted-foreground">{open.storage_path}</div>
                  <Button variant="outline" size="sm" className="mt-2" onClick={async () => {
                    if (!window.confirm("Delete this file from the brand's library? Content will stop using it.")) return;
                    await remove({ data: { id: open.id } });
                    setOpen(null);
                    qc.invalidateQueries({ queryKey: ["admin-brand-library"] });
                  }}><Trash2 className="mr-1.5 h-3.5 w-3.5" />Delete from library</Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
