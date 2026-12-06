import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Loader2, Wrench } from "lucide-react";
import { auditBrandWebsite } from "@/lib/brand-knowledge.functions";

const URL_OK = /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i;

/** Brand Profile > Audit report: checks the website as soon as an address is entered. Nothing is saved. */
export function AuditReport({ website }: { website: string }) {
  const audit = useServerFn(auditBrandWebsite);
  const [url, setUrl] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setUrl(URL_OK.test(website.trim()) ? website.trim() : ""), 900);
    return () => clearTimeout(t);
  }, [website]);

  const { data, isFetching, error } = useQuery({
    queryKey: ["website-audit", url],
    queryFn: () => audit({ data: { url } }),
    enabled: Boolean(url),
    staleTime: 10 * 60_000,
    retry: false,
  });

  if (!url) return <p className="text-sm text-muted-foreground">Enter your website above and LOVIZA checks it here.</p>;
  if (isFetching) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Checking your website...</p>;
  if (error) return <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : "Could not check the website."}</p>;
  if (!data) return null;
  if (!data.reachable) return <p className="text-sm text-muted-foreground">We could not open this website. Check the address, then edit it to try again.</p>;

  const fixes = data.checks.filter((c) => !c.ok);
  return (
    <div className="space-y-3">
      <p className="text-sm">
        <b>{data.passed} of {data.checks.length}</b> checks passed.{" "}
        {fixes.length ? `${fixes.length} quick ${fixes.length === 1 ? "fix" : "fixes"} below will help more customers find you.` : "Your website covers the basics."}
      </p>
      <ul className="grid gap-2 md:grid-cols-2">
        {data.checks.map((c) => (
          <li key={c.key} className="flex gap-2 rounded-md border p-2 text-sm">
            {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
            <div>
              <div className="font-medium">{c.label}</div>
              {!c.ok && <div className="text-xs text-muted-foreground">{c.tip}</div>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
