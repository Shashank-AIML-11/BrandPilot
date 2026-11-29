import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { approveUser, listPendingApprovals } from "@/lib/approval.functions";
import { Button } from "@/components/ui/button";

/** Test site: accounts waiting for approval, with an Approve button for each. */
export function AdminApprovals() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["admin-pending-approvals"],
    queryFn: () => listPendingApprovals(),
    refetchInterval: 20000,
  });
  const approve = useMutation({
    mutationFn: (userId: string) => approveUser({ data: { userId } }),
    onSuccess: () => {
      toast.success("Approved. They can use the app now.");
      queryClient.invalidateQueries({ queryKey: ["admin-pending-approvals"] });
      queryClient.invalidateQueries({ queryKey: ["admin-stats"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not approve"),
  });

  if (!data?.required) return null;
  return (
    <div className={`surface mb-4 space-y-3 p-5 ${data.rows.length ? "border-amber-400/60" : ""}`}>
      <h2 className="flex items-center gap-2 font-semibold">
        <UserCheck className="h-4 w-4" /> Waiting for approval ({data.rows.length})
      </h2>
      {data.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No one is waiting. New sign-ups on this site appear here.</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.rows.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{u.fullName || u.email}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {u.fullName ? `${u.email} · ` : ""}signed up {new Date(u.createdAt).toLocaleString()}
                </p>
              </div>
              <Button size="sm" onClick={() => approve.mutate(u.id)} disabled={approve.isPending}>
                {approve.isPending && approve.variables === u.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Approve
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
