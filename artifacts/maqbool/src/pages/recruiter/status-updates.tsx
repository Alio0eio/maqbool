import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@workspace/api-client-react";
import { ArrowRight, Send } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { Card, CardContent } from "@workspace/design-system/card";
import { Button } from "@workspace/design-system/button";
import { Checkbox } from "@workspace/design-system/checkbox";
import { cn } from "@workspace/design-system/utils";
import { PageHeader } from "@/components/shared/page-header";
import {
  getRecruiterApplications,
  updateRecruiterApplicationsStatus,
  useRecruiterContext,
} from "@/lib/recruiter-api";

const NEXT_STATUS: Record<string, string[]> = {
  applied: ["reviewing", "rejected"],
  reviewing: ["shortlisted", "rejected"],
  shortlisted: ["interviewing", "rejected"],
  interviewing: ["rejected"],
};

const PAGE_SIZE = 20;

export default function StatusUpdates() {
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const userId = context.data?.user.id;
  const canManageApplications = context.data?.activeCompany?.capabilities.includes("applications.manage") ?? false;
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [nextStatus, setNextStatus] = useState("");
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const applicationsQuery = useQuery({
    queryKey: ["recruiter-applications", userId, companyId, "status-updates", { page, limit: PAGE_SIZE }],
    queryFn: ({ signal }) => getRecruiterApplications({ page, limit: PAGE_SIZE }, signal),
    enabled: companyId !== undefined,
  });
  const applications = applicationsQuery.data?.applications ?? [];
  const total = applicationsQuery.data?.pagination.total ?? 0;
  const totalPages = applicationsQuery.data?.pagination.totalPages ?? 0;
  const selectedApplications = applications.filter((application) => selected.includes(application.id));
  const commonStatuses = selectedApplications.length
    ? [...new Set(selectedApplications.flatMap((application) => NEXT_STATUS[application.status] ?? []))]
        .filter((status) => selectedApplications.every((application) =>
          (NEXT_STATUS[application.status] ?? []).includes(status),
        ))
    : [];
  const bulkMutation = useMutation({
    mutationFn: () => updateRecruiterApplicationsStatus(selected, nextStatus),
    onSuccess: async (result) => {
      const failures = result.failedApplications;
      setSelected((current) => current.filter((id) => !result.succeededApplicationIds.includes(id)));
      setResultMessage(failures.length
        ? `${result.succeededApplicationIds.length} updated; ${failures.length} failed: ${failures.map((failure) => `${failure.applicationId}: ${failure.message}`).join("; ")}`
        : `${result.succeededApplicationIds.length} application${result.succeededApplicationIds.length === 1 ? "" : "s"} updated. Candidates were notified.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["recruiter-applications"] }),
        queryClient.invalidateQueries({ queryKey: ["recruiter-application"] }),
        queryClient.invalidateQueries({ queryKey: ["recruiter-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["recruiter-pipeline"] }),
        queryClient.invalidateQueries({ queryKey: ["recruiter-candidates"] }),
      ]);
    },
  });

  function toggle(id: number) {
    setSelected((current) => current.includes(id)
      ? current.filter((applicationId) => applicationId !== id)
      : current.length < 100 ? [...current, id] : current);
  }

  function updateStatus() {
    if (!commonStatuses.includes(nextStatus) || selected.length === 0 || bulkMutation.isPending) return;
    setResultMessage(null);
    bulkMutation.mutate();
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Status Updates"
        eyebrow={`${total} applications · ${selected.length} selected`}
        description="Move selected applications through supported status transitions."
      />

      {applicationsQuery.isPending ? (
        <p role="status" className="py-8 text-center text-sm text-muted-foreground">Loading applications…</p>
      ) : applicationsQuery.isError ? (
        <div className="py-8 text-center space-y-3">
          <p role="alert" className="text-sm text-destructive">
            {applicationsQuery.error instanceof ApiError || applicationsQuery.error instanceof Error
              ? applicationsQuery.error.message
              : "We couldn’t load applications."}
          </p>
          <Button variant="outline" onClick={() => void applicationsQuery.refetch()}>Retry</Button>
        </div>
      ) : !canManageApplications ? (
        <p role="alert" className="py-8 text-center text-sm text-destructive">Your company role does not have permission to update application statuses.</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          <Card className="lg:col-span-3 flex flex-col overflow-hidden">
            <div className="px-4 py-4 border-b border-border/60">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[15px] font-semibold text-foreground">Select applications</h2>
                  <span className="text-[12px] text-muted-foreground">{selected.length} selected (up to 100)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(
                    selected.length === applications.length
                      ? []
                      : applications.slice(0, 100).map((application) => application.id),
                  )}
                  className="text-[12.5px] text-primary hover:underline"
                >
                  {selected.length === applications.length ? "Deselect page" : "Select page"}
                </button>
              </div>
            </div>
            <div className="divide-y divide-border/60">
              {applications.map((application) => (
                <label
                  key={application.id}
                  className={cn(
                    "flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors",
                    selected.includes(application.id) ? "bg-primary/[0.05]" : "hover:bg-foreground/[0.03]",
                  )}
                >
                  <Checkbox
                    checked={selected.includes(application.id)}
                    onCheckedChange={() => toggle(application.id)}
                    disabled={!selected.includes(application.id) && selected.length >= 100}
                  />
                  <Avatar className="w-8 h-8 shrink-0">
                    <AvatarImage src={application.candidate.avatarUrl ?? ""} alt={application.candidate.name} />
                    <AvatarFallback className="bg-gradient-to-br from-primary to-secondary text-primary-foreground text-xs font-semibold">
                      {application.candidate.name.substring(0, 2).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13.5px] font-medium text-foreground truncate">{application.candidate.name}</div>
                    <div className="text-[12px] text-muted-foreground truncate">{application.job.title}</div>
                  </div>
                  <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs capitalize">
                    {application.status.replaceAll("_", " ")}
                  </span>
                </label>
              ))}
              {applications.length === 0 && (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground">No applications found.</p>
              )}
            </div>
          </Card>

          <div className="lg:col-span-2 space-y-4">
            <Card>
              <CardContent className="space-y-4 p-5">
                <h2 className="text-[15px] font-semibold text-foreground">Bulk status transition</h2>
                <label className="block space-y-1.5 text-sm">
                  <span>New status</span>
                  <select
                    aria-label="New application status"
                    value={nextStatus}
                    onChange={(event) => setNextStatus(event.target.value)}
                    disabled={selected.length === 0 || bulkMutation.isPending}
                    className="h-10 w-full rounded-md border border-input bg-background px-3"
                  >
                    <option value="">Choose an allowed transition</option>
                    {commonStatuses.map((status) => (
                      <option key={status} value={status}>{status.replaceAll("_", " ")}</option>
                    ))}
                  </select>
                </label>
                <Button
                  onClick={updateStatus}
                  disabled={!commonStatuses.includes(nextStatus) || selected.length === 0 || bulkMutation.isPending}
                  className="w-full gap-2"
                >
                  <ArrowRight size={16} />
                  {bulkMutation.isPending ? "Updating applications…" : "Update status"}
                </Button>
                {bulkMutation.isError && (
                  <p role="alert" className="text-sm text-destructive">
                    Status update failed. {bulkMutation.error instanceof Error ? bulkMutation.error.message : "Please try again."}
                  </p>
                )}
                {resultMessage && <p role="status" className="text-sm text-muted-foreground">{resultMessage}</p>}
              </CardContent>
            </Card>
            <Card>
              <CardContent className="space-y-2 p-5">
                <div className="flex items-center gap-2 text-[15px] font-semibold">
                  <Send size={16} /> Status messages
                </div>
                <p className="text-sm text-muted-foreground">
                  A separate bulk status-update message endpoint is not available yet. Successful status transitions above send the backend-supported application notification; bulk custom messages remain pending until that endpoint exists.
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {!applicationsQuery.isPending && !applicationsQuery.isError && totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border/60 pt-4">
          <p className="text-sm text-muted-foreground">Page {page} of {totalPages} · {total} applications</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => {
              setSelected([]);
              setPage((value) => value - 1);
            }}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => {
              setSelected([]);
              setPage((value) => value + 1);
            }}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}
