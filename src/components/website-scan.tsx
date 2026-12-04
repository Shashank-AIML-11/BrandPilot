import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Globe, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { scanBrandWebsite } from "@/lib/brand-knowledge.functions";

type Suggestion = Awaited<ReturnType<typeof scanBrandWebsite>>;

const FIELDS: Array<{ key: keyof Suggestion["fields"]; label: string; long: boolean }> = [
  { key: "business_name", label: "Business name", long: false },
  { key: "industry", label: "Industry", long: false },
  { key: "description", label: "Business description", long: true },
  { key: "products_services", label: "Products & services", long: true },
  { key: "icp", label: "Ideal customer", long: true },
  { key: "propositions", label: "Value propositions", long: true },
  { key: "tone", label: "Tone of voice", long: false },
  { key: "keywords", label: "Keywords", long: false },
  { key: "current_offers", label: "Current offers", long: true },
  { key: "testimonials", label: "Testimonials", long: true },
  { key: "competitors", label: "Competitors", long: false },
  { key: "locations", label: "Locations", long: false },
  { key: "languages", label: "Languages", long: false },
  { key: "voice_dos_donts", label: "Voice do's and don'ts", long: true },
  { key: "compliance_notes", label: "Compliance notes", long: true },
];

export interface ScanApproval {
  fields: Partial<Record<keyof Suggestion["fields"], string>>;
  handles: Record<string, string>;
  color: string | null;
}

/**
 * Reads the website and fills the Brand Profile form directly. Nothing is saved: the person checks
 * the fields on the page, edits anything, then presses Save profile (or Discard to undo the scan).
 * Facts read from the site replace what is in the form; guesses ("inferred") only fill empty fields,
 * so a wrong guess never overwrites something the person wrote.
 */
export function WebsiteScan({
  website,
  brandId,
  current,
  currentHandles,
  onApprove,
}: {
  website: string;
  brandId?: string | undefined;
  current: Record<string, string>;
  currentHandles: Record<string, string>;
  onApprove: (a: ScanApproval & { filled: string[]; toCheck: string[] }) => void;
}) {
  const scan = useServerFn(scanBrandWebsite);

  const run = useMutation({
    mutationFn: () => {
      if (!website.trim()) throw new Error("Enter your website address first.");
      return scan({ data: { url: website.trim(), ...(brandId ? { brandId } : {}) } });
    },
    onSuccess: (s) => {
      const fields: ScanApproval["fields"] = {};
      const filled: string[] = [];
      const toCheck: string[] = [];
      for (const f of FIELDS) {
        const text = (s.fields[f.key] ?? "").trim();
        if (!text) continue;
        const guess = s.inferred.includes(f.key);
        const hasValue = !!(current[f.key] ?? "").trim();
        if (guess && hasValue) continue; // never let a guess replace what the person wrote
        if ((current[f.key] ?? "").trim() === text) continue;
        fields[f.key] = text;
        filled.push(f.label);
        if (guess) toCheck.push(f.label);
      }
      const handles: Record<string, string> = {};
      for (const [k, val] of Object.entries(s.social_handles)) {
        const v = (val ?? "").trim();
        if (v && !(currentHandles[k] ?? "").trim()) {
          handles[k] = v;
          filled.push(`${k} handle`);
        }
      }
      const color = s.brand_color && /^#[0-9a-fA-F]{6}$/.test(s.brand_color) ? s.brand_color : null;
      if (!filled.length && !color) {
        toast.message("The website did not give anything new to fill in.");
        return;
      }
      onApprove({ fields, handles, color, filled, toCheck });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not read the website"),
  });

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" size="sm" variant="secondary" onClick={() => run.mutate()} disabled={run.isPending}>
        {run.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Globe className="mr-1.5 h-3.5 w-3.5" />}
        {run.isPending ? "Reading your website..." : "Scan website and fill profile"}
      </Button>
      <p className="text-xs text-muted-foreground">
        Fills the fields below from your website. Check them, edit anything, then press Save profile. Discard undoes it.
      </p>
    </div>
  );
}
