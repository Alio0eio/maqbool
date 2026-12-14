import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams, useSearch } from "wouter";
import { ApiError } from "@workspace/api-client-react";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { ViewfinderCard } from "@/components/shared/viewfinder-card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@workspace/design-system/table";
import { Button } from "@workspace/design-system/button";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { Badge } from "@workspace/design-system/badge";
import { MatchScoreBadge, StatusBadge } from "@/components/shared/badges";
import { compareRecruiterApplications, useRecruiterContext } from "@/lib/recruiter-api";
import NotFound from "@/pages/not-found";

export default function CandidateComparison() {
  const params = useParams<{ id: string }>();
  const parsedJobId = Number(params.id);
  const jobId = Number.isSafeInteger(parsedJobId) && parsedJobId > 0 ? parsedJobId : undefined;
  const search = useSearch();
  const selectedIds = new URLSearchParams(search).get("applications")?.split(",").map(Number) ?? [];
  const validIds = selectedIds.length >= 2 && selectedIds.length <= 10 &&
    selectedIds.every((id) => Number.isSafeInteger(id) && id > 0) &&
    new Set(selectedIds).size === selectedIds.length;
  const [, setLocation] = useLocation();
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const comparisonQuery = useQuery({
    queryKey: ["recruiter-application-comparison", context.data?.user.id, companyId, selectedIds],
    queryFn: ({ signal }) => compareRecruiterApplications(selectedIds, signal),
    enabled: validIds && companyId !== undefined,
    retry: 1,
  });

  if (jobId === undefined) return <NotFound />;
  if (!validIds) {
    return (
      <div className="space-y-4 py-12 text-center">
        <p role="alert" className="text-sm text-destructive">Select between 2 and 10 unique applicants to compare.</p>
        <Button variant="outline" onClick={() => setLocation(`/recruiter/jobs/${jobId}/applicants`)}>Back to applicants</Button>
      </div>
    );
  }
  if (comparisonQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading comparison…</p>;
  }
  if (comparisonQuery.isError) {
    const notFound = comparisonQuery.error instanceof ApiError && comparisonQuery.error.status === 404;
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">
          {notFound ? "One or more selected applications are no longer available." : "We couldn’t load this comparison."}
        </p>
        {!notFound && <Button variant="outline" onClick={() => void comparisonQuery.refetch()}>Retry</Button>}
      </div>
    );
  }

  const applications = comparisonQuery.data ?? [];
  const jobTitle = applications[0]?.job.title ?? "Candidate Comparison";
  if (applications.some((application) => application.job.id !== jobId)) {
    return (
      <div className="space-y-4 py-12 text-center">
        <p role="alert" className="text-sm text-destructive">The selected applications do not belong to this job.</p>
        <Button variant="outline" onClick={() => setLocation(`/recruiter/jobs/${jobId}/applicants`)}>Back to applicants</Button>
      </div>
    );
  }
  const sortedApplications = [...applications].sort((left, right) => (right.aiScore ?? -1) - (left.aiScore ?? -1));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Candidate Comparison"
        eyebrow={`${jobTitle} · Comparing ${sortedApplications.length} candidates`}
        actions={
          <Button variant="ghost" size="icon" onClick={() => setLocation(`/recruiter/jobs/${jobId}/applicants`)} aria-label="Back to applicants">
            <ArrowLeft className="w-[18px] h-[18px]" />
          </Button>
        }
      />

      <ViewfinderCard>
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-[180px]" />
              {sortedApplications.map((application, index) => {
                const candidate = application.candidate;
                return (
                  <TableHead key={application.applicationId} className={`text-center align-top py-5 px-3 min-w-[180px] ${index === 0 ? "bg-gradient-to-b from-secondary/[0.07] to-transparent" : ""}`}>
                    {index === 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-secondary/10 text-secondary px-2.5 py-0.5 text-[11px] font-semibold mb-2">
                        Highest available score
                      </span>
                    )}
                    <Avatar className="w-14 h-14 mx-auto mb-2 ring-2 ring-white shadow-[0_0_0_1px_hsl(var(--border))]">
                      <AvatarImage src={candidate.avatarUrl ?? ""} alt={candidate.name} />
                      <AvatarFallback className="bg-gradient-to-br from-primary to-secondary text-primary-foreground font-semibold text-xl">
                        {candidate.name.substring(0, 2).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="font-semibold text-[13.5px] text-foreground">{candidate.name}</div>
                    <div className="text-[11.5px] text-muted-foreground mt-0.5">{candidate.yearsOfExperience ?? "—"} years experience</div>
                    <div className="flex justify-center mt-2">
                      {application.aiScore == null ? <span className="text-xs text-muted-foreground">Not scored</span> : <MatchScoreBadge score={application.aiScore} size="sm" />}
                    </div>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="px-4 py-3 text-[13px] text-muted-foreground font-medium">Application status</TableCell>
              {sortedApplications.map((application) => (
                <TableCell key={application.applicationId} className="px-3 py-3 text-center"><StatusBadge status={application.status} /></TableCell>
              ))}
            </TableRow>
            <TableRow>
              <TableCell className="px-4 py-3 text-[13px] text-muted-foreground font-medium">Pipeline stage</TableCell>
              {sortedApplications.map((application) => (
                <TableCell key={application.applicationId} className="px-3 py-3 text-center"><StatusBadge status={application.stage} /></TableCell>
              ))}
            </TableRow>
            <TableRow>
              <TableCell className="px-4 py-3 text-[13px] text-muted-foreground font-medium">Applied</TableCell>
              {sortedApplications.map((application) => (
                <TableCell key={application.applicationId} className="px-3 py-3 text-center text-[13px]">
                  {new Date(application.appliedAt).toLocaleDateString()}
                </TableCell>
              ))}
            </TableRow>
            <TableRow>
              <TableCell className="px-4 py-3 text-[13px] text-muted-foreground font-medium">Skills</TableCell>
              {sortedApplications.map((application) => (
                <TableCell key={application.applicationId} className="px-3 py-3">
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {application.candidate.skills.map((skill) => <Badge key={skill} variant="subtle">{skill}</Badge>)}
                  </div>
                </TableCell>
              ))}
            </TableRow>
            <TableRow>
              <TableCell className="px-4 py-3 text-[13px] text-muted-foreground font-medium">AI assessment</TableCell>
              {sortedApplications.map((application) => (
                <TableCell key={application.applicationId} className="px-3 py-3 text-center text-[13px] text-muted-foreground">
                  {application.aiSummary ?? "No assessment available."}
                </TableCell>
              ))}
            </TableRow>
          </TableBody>
          <TableFooter>
            <TableRow className="hover:bg-transparent">
              <TableCell className="px-4" />
              {sortedApplications.map((application) => (
                <TableCell key={application.applicationId} className="px-3 py-3">
                  <div className="flex flex-col gap-2">
                    <Button variant="outline" size="sm" className="w-full" onClick={() => setLocation(`/recruiter/candidates/${application.candidate.id}`)}>
                      View Profile
                    </Button>
                    <Button size="sm" className="w-full" onClick={() => setLocation(`/recruiter/interviews/${application.applicationId}/invite`)}>
                      Invite
                    </Button>
                  </div>
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        </Table>
      </ViewfinderCard>
    </div>
  );
}
