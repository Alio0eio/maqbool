import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { ApiError } from "@workspace/api-client-react";
import { ArrowLeft, Search, CheckSquare, GitCompare, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { FilterTabs } from "@/components/shared/filter-tabs";
import { MatchScoreBadge, StatusBadge, AITag } from "@/components/shared/badges";
import { PageHeader } from "@/components/shared/page-header";
import { ViewfinderCard } from "@/components/shared/viewfinder-card";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@workspace/design-system/button";
import { Input } from "@workspace/design-system/input";
import { Badge } from "@workspace/design-system/badge";
import { Checkbox } from "@workspace/design-system/checkbox";
import { CardContent } from "@workspace/design-system/card";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { cn } from "@workspace/design-system/utils";
import { getRecruiterJob, getRecruiterJobApplicants, useRecruiterContext } from "@/lib/recruiter-api";
import NotFound from "@/pages/not-found";

const STAGES = ["All", "Applied", "Screening", "Interview", "Decision", "Offer", "Hired", "Rejected"];
const PAGE_SIZE = 20;

export default function JobApplicants() {
  const params = useParams<{ id: string }>();
  const parsedJobId = Number(params.id);
  const jobId = Number.isSafeInteger(parsedJobId) && parsedJobId > 0 ? parsedJobId : undefined;
  const [, setLocation] = useLocation();
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const [selected, setSelected] = useState<number[]>([]);
  const [stageFilter, setStageFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => setPage(1), [stageFilter, debouncedSearch]);

  const jobQuery = useQuery({
    queryKey: ["recruiter-job", context.data?.user.id, companyId, jobId],
    queryFn: ({ signal }) => {
      if (jobId === undefined) throw new Error("A valid job ID is required.");
      return getRecruiterJob(jobId, signal);
    },
    enabled: jobId !== undefined && companyId !== undefined,
  });
  const applicantsQuery = useQuery({
    queryKey: ["recruiter-applications", context.data?.user.id, companyId, "job", jobId, {
      page, limit: PAGE_SIZE, search: debouncedSearch, stage: stageFilter === "All" ? undefined : stageFilter.toLowerCase(),
    }],
    queryFn: ({ signal }) => {
      if (jobId === undefined) throw new Error("A valid job ID is required.");
      return getRecruiterJobApplicants(jobId, {
        page,
        limit: PAGE_SIZE,
        search: debouncedSearch || undefined,
        stage: stageFilter === "All" ? undefined : stageFilter.toLowerCase() as "applied" | "screening" | "interview" | "decision" | "offer" | "hired" | "rejected",
      }, signal);
    },
    enabled: jobId !== undefined && companyId !== undefined,
    placeholderData: (previous) => previous,
  });

  if (jobId === undefined) return <NotFound />;
  if (jobQuery.isPending || applicantsQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading applicants…</p>;
  }
  const requestError = jobQuery.error ?? applicantsQuery.error;
  if (requestError) {
    const notFound = requestError instanceof ApiError && requestError.status === 404;
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">
          {notFound ? "We couldn’t find this job or its applicants." : "We couldn’t load applicants."}
        </p>
        {!notFound && (
          <Button variant="outline" onClick={() => {
            void jobQuery.refetch();
            void applicantsQuery.refetch();
          }}>Retry</Button>
        )}
      </div>
    );
  }

  const job = jobQuery.data;
  const applicants = applicantsQuery.data?.applications ?? [];
  const total = applicantsQuery.data?.pagination.total ?? 0;
  const totalPages = applicantsQuery.data?.pagination.totalPages ?? 0;

  function toggleSelect(applicationId: number) {
    setSelected((previous) => previous.includes(applicationId)
      ? previous.filter((id) => id !== applicationId)
      : previous.length < 100 ? [...previous, applicationId] : previous);
  }

  function selectionUrl(path: string) {
    const query = selected.length ? `?applications=${selected.join(",")}` : "";
    return `${path}${query}`;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={job?.title ?? "Applicants"}
        eyebrow={`${total} applicant${total === 1 ? "" : "s"} · newest first`}
        actions={
          <Button variant="ghost" size="icon" onClick={() => setLocation("/recruiter/jobs")} aria-label="Back to jobs">
            <ArrowLeft className="w-[18px] h-[18px]" />
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <FilterTabs<string>
          aria-label="Filter by stage"
          value={stageFilter}
          onChange={setStageFilter}
          options={STAGES.map((stage) => ({ value: stage, label: stage }))}
        />
        <div className="flex-1" />
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            aria-label="Search applicants"
            placeholder="Search applicants…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-10 pl-10 pr-4 rounded-full w-56 bg-white/80"
          />
        </div>
      </div>

      <div className="space-y-3">
        {applicants.map((application) => {
          const candidate = application.candidate;
          const isSelected = selected.includes(application.id);
          return (
            <ViewfinderCard key={application.id} className={cn(isSelected && "ring-1 ring-primary/30 border-primary/40")}>
              <CardContent className="p-4">
                <div className="flex items-center gap-4">
                  <Checkbox
                    checked={isSelected}
                    disabled={!isSelected && selected.length >= 100}
                    onCheckedChange={() => toggleSelect(application.id)}
                  />
                  <Avatar className="w-12 h-12 ring-2 ring-white shadow-[0_0_0_1px_hsl(var(--border))] shrink-0">
                    <AvatarImage src={candidate.avatarUrl ?? ""} alt={candidate.name} />
                    <AvatarFallback className="bg-gradient-to-br from-primary to-secondary text-primary-foreground font-semibold text-sm">
                      {candidate.name.substring(0, 2).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-foreground text-[14px]">{candidate.name}</span>
                      {application.aiScore != null && <AITag />}
                    </div>
                    <div className="text-[12.5px] text-muted-foreground mt-0.5 truncate">{candidate.headline}</div>
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {candidate.skills.slice(0, 4).map((skill) => <Badge key={skill} variant="subtle">{skill}</Badge>)}
                    </div>
                  </div>
                  <div className="flex items-center gap-6 shrink-0">
                    <div className="text-center hidden md:block">
                      <div className="text-[11px] text-muted-foreground mb-1">Match</div>
                      {application.aiScore == null ? <span className="text-xs text-muted-foreground">Not scored</span> : <MatchScoreBadge score={application.aiScore} size="md" />}
                    </div>
                    <div className="hidden lg:block">
                      <div className="text-[11px] text-muted-foreground mb-1">Stage</div>
                      <StatusBadge status={application.stage} />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button variant="outline" size="sm" onClick={() => setLocation(`/recruiter/applications/${application.id}`)}>Review</Button>
                    <Button size="sm" onClick={() => setLocation(`/recruiter/interviews/${application.id}/invite`)}>Invite</Button>
                  </div>
                </div>
                {application.aiSummary && (
                  <div className="mt-3 sm:ml-[132px] bg-gradient-to-br from-info/[0.07] to-secondary/[0.02] border border-info/10 rounded-xl p-3 flex items-start gap-2">
                    <AITag />
                    <p className="text-[12.5px] text-foreground/90 leading-relaxed">{application.aiSummary}</p>
                  </div>
                )}
              </CardContent>
            </ViewfinderCard>
          );
        })}
        {applicants.length === 0 && (
          <EmptyState
            title="No applicants in this stage"
            description="Try a different stage filter or clear your search to see more candidates."
            action={(stageFilter !== "All" || search) ? (
              <Button variant="outline" onClick={() => { setStageFilter("All"); setSearch(""); }}>Clear filters</Button>
            ) : undefined}
          />
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border/60 pt-4">
          <p className="text-sm text-muted-foreground">Page {page} of {totalPages} · {total} applicants</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
          </div>
        </div>
      )}

      <AnimatePresence>
        {selected.length > 0 && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ type: "spring", bounce: 0.2, duration: 0.45 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 rounded-full bg-foreground text-background pl-5 pr-2 py-2 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.5)]"
            role="region"
            aria-label="Selection actions"
          >
            <span className="text-[13px] font-medium tabular-nums">{selected.length} selected</span>
            <Button
              size="sm"
              variant="secondary"
              className="rounded-full bg-white/15 text-background hover:bg-white/25"
              disabled={selected.length < 2 || selected.length > 10}
              onClick={() => setLocation(selectionUrl(`/recruiter/jobs/${jobId}/applicants/compare`))}
            >
              <GitCompare className="w-[15px] h-[15px]" /> Compare
            </Button>
            <Button
              size="sm"
              className="rounded-full bg-white text-foreground hover:bg-white/90"
              onClick={() => setLocation(selectionUrl(`/recruiter/jobs/${jobId}/applicants/bulk`))}
            >
              <CheckSquare className="w-[15px] h-[15px]" /> Bulk action
            </Button>
            <Button size="icon" variant="ghost" className="rounded-full text-background/70 hover:text-background hover:bg-white/10 h-8 w-8" aria-label="Clear selection" onClick={() => setSelected([])}>
              <X className="w-4 h-4" />
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
