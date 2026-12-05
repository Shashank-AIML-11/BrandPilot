import { useEffect, useMemo, useState } from "react";
import { Download, Loader2, MessageCircle, Share2 } from "lucide-react";
import { toast } from "sonner";
import { markdownToPlain } from "@/components/markdown-text";
import type { ContentItem } from "@/components/content-detail-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { VIDEO_TYPES } from "@/lib/content/types";
import { whatsappNumber } from "@/lib/leads-score";
import { cachedMediaUrl } from "@/lib/media";

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "content";

interface ShareFile {
  url: string;
  name: string;
  type: string;
}

/** The pictures, slides and videos a card holds, in the order they should be shared. */
function filesFor(item: ContentItem): ShareFile[] {
  const base = `${item.scheduled_date}-${slug(item.title)}`;
  const out: ShareFile[] = [];
  if (VIDEO_TYPES.includes(item.type as never)) {
    const u = cachedMediaUrl(item.video_url);
    if (u) out.push({ url: u, name: `${base}.mp4`, type: "video/mp4" });
  } else if (item.type === "carousel") {
    (item.carousel_image_urls ?? []).filter(Boolean).forEach((p, i) => {
      const u = cachedMediaUrl(p);
      if (u) out.push({ url: u, name: `${base}-slide-${i + 1}.png`, type: "image/png" });
    });
  } else if (item.image_url) {
    const u = cachedMediaUrl(item.image_url);
    if (u) out.push({ url: u, name: `${base}.png`, type: "image/png" });
  }
  return out;
}

function messageFor(items: ContentItem[]): string {
  const parts = items.map((it, i) => {
    const text = markdownToPlain(it.caption || it.summary || it.body || "").replace(/\s+/g, " ").trim().slice(0, 220);
    return `${i + 1}. ${it.title}${text ? `\n${text}` : ""}`;
  });
  return `Hi! Here is your free week of social media content from LOVIZA (${items.length} posts). The pictures and videos are attached.\n\n${parts.join("\n\n")}\n\nTell me what you'd like changed. If you like it, I can keep this going every week.\n\nShashank, LOVIZA`.slice(0, 3500);
}

/** Share the ticked calendar cards on WhatsApp: the text opens in WhatsApp, the files go through your device's share sheet. */
export function ShareWhatsAppDialog({ open, onOpenChange, items }: { open: boolean; onOpenChange: (v: boolean) => void; items: ContentItem[] }) {
  const [phone, setPhone] = useState("");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(false);
  const list = useMemo(() => items.flatMap((i) => filesFor(i)), [items]);
  const canShareFiles = typeof navigator !== "undefined" && typeof navigator.canShare === "function";

  useEffect(() => {
    if (!open) return;
    setText(messageFor(items));
    setFiles([]);
    let stop = false;
    setLoading(true);
    // Files are fetched now so the Share button works the moment it is pressed (browsers require a quick tap).
    void (async () => {
      const got: File[] = [];
      for (const f of list) {
        try {
          const res = await fetch(f.url);
          if (!res.ok) continue;
          got.push(new File([await res.blob()], f.name, { type: f.type }));
        } catch {
          /* a file that cannot be fetched is skipped */
        }
        if (stop) return;
      }
      if (!stop) {
        setFiles(got);
        setLoading(false);
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const number = whatsappNumber(phone);
  const openWhatsApp = () => {
    const base = number ? `https://wa.me/${number}` : "https://wa.me/";
    window.open(`${base}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };
  const shareFiles = async () => {
    try {
      if (!files.length || !navigator.canShare?.({ files })) {
        toast.error("This browser cannot share files. Use Download files, then attach them in WhatsApp.");
        return;
      }
      await navigator.share({ files, text: "Your free week of content from LOVIZA" });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) toast.error("Sharing did not start. Use Download files instead.");
    }
  };
  const download = () => {
    for (const f of files) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Share {items.length} card{items.length === 1 ? "" : "s"} on WhatsApp</DialogTitle>
          <DialogDescription>
            WhatsApp links can carry text only, so it takes two taps: open the chat with the message, then send the pictures and videos.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input placeholder="Their WhatsApp number (optional), e.g. 98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} />
          {phone.trim() && !number && <p className="text-xs text-destructive">That does not look like an Indian mobile number. WhatsApp will ask you to pick the contact instead.</p>}
          <Textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} />
          <p className="text-xs text-muted-foreground">
            {loading ? "Getting the files ready…" : `${files.length} of ${list.length} file${list.length === 1 ? "" : "s"} ready`}
            {list.length === 0 ? " (these cards have no picture or video yet, so only the text is shared)" : ""}
          </p>
        </div>
        <DialogFooter className="flex-wrap gap-2 sm:justify-start">
          <Button onClick={openWhatsApp} disabled={!text.trim()}>
            <MessageCircle className="mr-2 h-4 w-4" /> 1. Open WhatsApp with message
          </Button>
          {canShareFiles && (
            <Button variant="outline" onClick={() => void shareFiles()} disabled={loading || !files.length}>
              {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Share2 className="mr-2 h-4 w-4" />} 2. Share files
            </Button>
          )}
          <Button variant="outline" onClick={download} disabled={loading || !files.length}>
            <Download className="mr-2 h-4 w-4" /> Download files
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
