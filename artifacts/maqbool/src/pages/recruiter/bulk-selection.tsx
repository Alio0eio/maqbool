import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useParams, useSearch } from "wouter";
import { ApiError } from "@workspace/api-client-react";
import { ArrowLeft, ArrowRight, CheckSquare, Mail, Send, UserX } from "lucide-react";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { MatchScoreBadge, StatusBadge } from "@/components/shared/badges";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { Badge } from "@workspace/design-system/badge";
import { Button } from "@workspace/design-system/button";
import { Card } from "@workspace/design-system/card";
import { Checkbox } from "@workspace/design-system/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/design-system/table";
import { PageHeader } from "@/components/shared/page-header";
import { cn } from "@workspace/design-system/utils";
import {
  getRecruiterJob,
  getRecruiterJobApplicants,
  updateRecruiterApplicationStage,
  updateRecruiterApplicationsStatus,
  useRecruiterContext,
} from "@/lib/recruiter-api";
import { toast } from "@workspace/design-system/hooks/use-toast";
import NotFound from "@/pages/not-found";

const STAGE_ORDER = ["applied", "screening", "interview", "decision", "offer", "hired"] as const;
const ACTIONS = [
  { value: "advance", label: "Advance stage", hint: "Move to the next stage", icon: ArrowRight, disabled: false },
  { value: "invite", label: "Interview invite", hint: "Not available yet", icon: Send, disabled: true },
  { value: "message", label: "Send message", hint: "Not available yet", icon: Mail, disabled: true },
  { value: "reject", label: "Reject", hint: "Close these applications", icon: UserX, disabled: false },
] as const;
type BulkAction = (typeof ACTIONS)[number]["value"];

export default function BulkSelection() {
  const params = useParams<{ id: string }>();
  const parsedJobId = Number(params.id);
  const jobId = Number.isSafeInteger(parsedJobId) && parsedJobId > 0 ? parsedJobId : undefined;
  const search = useSearch();
  const requestedIds = new URLSearchParams(search).get("applications")?.split(",").map(Number) ?? [];
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const [selected, setSelected] = useState<number[]>([]);
  const [selectionInitialized, setSelectionInitialized] = useState(false);
  const [action, setAction] = useState<BulkAction | "">("");
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [isApplying, setIsApplying] = useState(false);

  const jobQuery = useQuery({
    queryKey: ["recruiter-job", context.data?.user.id, companyId, jobId],
    queryFn: ({ signal }) => {
      if (jobId === undefined) throw new Error("A valid job ID is required.");
      return getRecruiterJob(jobId, signal);
    },
    enabled: jobId !== undefined && companyId !== undefined,
  });
  const applicantsQuery = useQuery({
    queryKey: ["recruiter-applications", context.data?.user.id, companyId, "job", jobId, { page: 1, limit: 100 }],
    queryFn: ({ signal }) => {
      if (jobId === undefined) throw new Error("A valid job ID is required.");
      return getRecruiterJobApplicants(jobId, { page: 1, limit: 100 }, signal);
    },
    enabled: jobId !== undefined && companyId !== undefined,
  });
  const apps = applicantsQuery.data?.applications ?? [];
  const appIds = useMemo(() => apps.map((application) => application.id), [apps]);

  useEffect(() => {
    if (selectionInitialized || !applicantsQuery.data) return;
    const availableIds = new Set(appIds);
    setSelected(requestedIds.length > 0
      ? requestedIds.filter((id) => availableIds.has(id))
      : appIds);
    setSelectionInitialized(true);
  }, [appIds, applicantsQuery.data, requestedIds, selectionInitialized]);

  if (jobId === undefined) return <NotFound />;
  if (jobQuery.isPending || applicantsQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading applications…</p>;
  }
  const requestError = jobQuery.error ?? applicantsQuery.error;
  if (requestError) {
    const notFound = requestError instanceof ApiError && requestError.status === 404;
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">
          {notFound ? "We couldn’t find this job or its applications." : "We couldn’t load applications."}
        </p>
        {!notFound && <Button variant="outline" onClick={() => {
          void jobQuery.refetch();
          void applicantsQuery.refetch();
        }}>Retry</Button>}
      </div>
    );
  }

  const job = jobQuery.data;
  const pagination = applicantsQuery.data?.pagination;
  if (!job || !pagination) return <NotFound />;
  const selectedApplications = apps.filter((application) => selected.includes(application.id));

  const toggle = (id: number) => setSelected((previous) =>
    previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]);
  const toggleAll = () => setSelected(selected.length === apps.length ? [] : apps.map((application) => application.id));

  async function apply() {
    if (!action || selectedApplications.length === 0 || isApplying) return;
    if (action === "invite" || action === "message") return;
    setIsApplying(true);
    setConfirmation(null);
    try {
      if (action === "reject") {
        const result = await updateRecruiterApplicationsStatus(
          selectedApplications.map((application) => application.id),
          "rejected",
        );
        if (result && typeof result === "object" && "failedApplications" in result &&
          Array.isArray(result.failedApplications) && result.failedApplications.length > 0) {
          setConfirmation(`${"succeededApplicationIds" in result && Array.isArray(result.succeededApplicationIds)
            ? result.succeededApplicationIds.length
            : 0} rejected; ${result.failedApplications.length} could not be updated.`);
        } else {
          setConfirmation(`Rejected ${selectedApplications.length} application${selectedApplications.length === 1 ? "" : "s"}.`);
        }
      } else {
        const results = await Promise.allSettled(selectedApplications.map((application) => {
          const currentIndex = STAGE_ORDER.indexOf(application.stage as (typeof STAGE_ORDER)[number]);
          const nextStage = currentIndex >= 0 && currentIndex < STAGE_ORDER.length - 1
            ? STAGE_ORDER[currentIndex + 1]
            : application.stage;
          return nextStage === application.stage
            ? Promise.resolve()
            : updateRecruiterApplicationStage(application.id, nextStage);
        }));
        const succeeded = results.filter((result) => result.status === "fulfilled").length;
        const failed = results.length - succeeded;
        setConfirmation(failed > 0
          ? `${succeeded} advanced; ${failed} could not be updated.`
          : `Advanced ${succeeded} application${succeeded === 1 ? "" : "s"} to the next stage.`);
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["recruiter-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["recruiter-pipeline"] }),
        queryClient.invalidateQueries({ queryKey: ["recruiter-applications"] }),
        queryClient.invalidateQueries({ queryKey: ["recruiter-candidates"] }),
      ]);
    } catch (error) {
      toast({
        title: "Couldn't update applications",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsApplying(false);
    }
  }

  return (
    <div className="pb-12 space-y-6">
      <PageHeader
        title="Bulk Candidate Actions"
        eyebrow={`${job.title} · ${selected.length} of ${apps.length} selected`}
        actions={
          <Button variant="ghost" size="icon" onClick={() => setLocation(`/recruiter/jobs/${job.id}/applicants`)} aria-label="Back to applicants">
            <ArrowLeft className="w-[18px] h-[18px]" />
          </Button>
        }
      />
      {pagination.total > apps.length && (
        <p role="status" className="text-sm text-muted-foreground">
          Bulk selection includes the first {apps.length} of {pagination.total} applications.
        </p>
      )}
      {confirmation && (
        <div className="p-3 rounded-[10px] bg-success/10 border border-success/30 text-[13px] text-success font-medium animate-in fade-in">
          {confirmation}
        </div>
      )}

      <Card className="p-5 space-y-5">
        <div className="flex items-center gap-4 flex-wrap">
          <Button variant="ghost" size="sm" onClick={toggleAll} className="gap-2">
            <CheckSquare className={cn("w-4 h-4", selected.length === apps.length && "text-primary")} />
            {selected.length === apps.length ? "Deselect all" : "Select all"}
          </Button>
          <div className="h-4 w-px bg-border" />
          <span className="text-[13.5px] font-semibold text-foreground tabular-nums">{selected.length} selected</span>
        </div>

        <div role="radiogroup" aria-label="Bulk action" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {ACTIONS.map((item) => {
            const active = action === item.value;
            const danger = item.value === "reject";
            return (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={item.disabled || isApplying}
                onClick={() => setAction(item.value)}
                className={cn(
                  "flex items-center gap-3 rounded-2xl border-2 p-3.5 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50",
                  active
                    ? danger ? "border-destructive bg-destructive/[0.06]" : "border-primary bg-primary/[0.05]"
                    : "border-border/70 bg-white hover:border-foreground/20",
                )}
              >
                <span className={cn("w-9 h-9 rounded-xl flex items-center justify-center shrink-0", active ? (danger ? "bg-destructive text-white" : "bg-primary text-primary-foreground") : "bg-muted text-muted-foreground")}>
                  <item.icon className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold text-foreground">{item.label}</span>
                  <span className="block text-[12px] text-muted-foreground truncate">{item.hint}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex justify-end">
          {action === "reject" ? (
            <ConfirmAction
              title={`Reject ${selected.length} application${selected.length === 1 ? "" : "s"}?`}
              description="Their applications will be closed. This can’t be undone from this screen."
              confirmLabel="Reject applications"
              onConfirm={() => void apply()}
            >
              <Button variant="destructive" disabled={selected.length === 0 || isApplying}>
                <UserX className="w-[15px] h-[15px]" /> {isApplying ? "Updating…" : "Reject selected"}
              </Button>
            </ConfirmAction>
          ) : (
            <Button onClick={() => void apply()} disabled={action !== "advance" || selected.length === 0 || isApplying}>
              {isApplying ? "Updating…" : "Apply to selected"}
            </Button>
          )}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="px-4 w-10"><Checkbox checked={selected.length === apps.length} onCheckedChange={toggleAll} /></TableHead>
              <TableHead className="px-4">Candidate</TableHead>
              <TableHead className="px-4 hidden md:table-cell">Skills</TableHead>
              <TableHead className="px-4">AI Score</TableHead>
              <TableHead className="px-4">Stage</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {apps.map((application) => {
              const candidate = application.candidate;
              const isSelected = selected.includes(application.id);
              return (
                <TableRow
                  key={application.id}
                  data-testid={`row-${candidate.id}`}
                  data-state={isSelected ? "selected" : undefined}
                  className="cursor-pointer"
                  onClick={() => toggle(application.id)}
                >
                  <TableCell className="px-4" onClick={(event) => event.stopPropagation()}>
                    <Checkbox checked={isSelected} onCheckedChange={() => toggle(application.id)} />
                  </TableCell>
                  <TableCell className="px-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar className="w-9 h-9 ring-2 ring-white shadow-[0_0_0_1px_hsl(var(--border))] shrink-0">
                        <AvatarImage src={candidate.avatarUrl ?? ""} alt={candidate.name} />
                        <AvatarFallback className="bg-gradient-to-br from-primary to-secondary text-primary-foreground font-semibold text-sm">
                          {candidate.name.substring(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="font-medium text-foreground text-[13.5px] truncate">{candidate.name}</div>
                        <div className="text-[12px] text-muted-foreground truncate">{candidate.location}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="px-4 hidden md:table-cell">
                    <div className="flex flex-wrap gap-1.5">
                      {candidate.skills.slice(0, 3).map((skill) => <Badge key={skill} variant="subtle">{skill}</Badge>)}
                    </div>
                  </TableCell>
                  <TableCell className="px-4">
                    {application.aiScore == null ? <span className="text-xs text-muted-foreground">Not scored</span> : <MatchScoreBadge score={application.aiScore} size="sm" />}
                  </TableCell>
                  <TableCell className="px-4"><StatusBadge status={application.stage} /></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
