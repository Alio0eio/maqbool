import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { ApiError } from "@workspace/api-client-react";
import { ArrowLeft, Gift, Mail } from "lucide-react";
import { MatchScoreBadge, AITag, StatusBadge } from "@/components/shared/badges";
import { PageHeader } from "@/components/shared/page-header";
import { ViewfinderCard } from "@/components/shared/viewfinder-card";
import { Button } from "@workspace/design-system/button";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { getRecruiterApplication, useRecruiterContext } from "@/lib/recruiter-api";
import NotFound from "@/pages/not-found";

export default function FinalDecision() {
  const params = useParams<{ id: string }>();
  const parsedId = Number(params.id);
  const applicationId = Number.isSafeInteger(parsedId) && parsedId > 0 ? parsedId : undefined;
  const [, setLocation] = useLocation();
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const applicationQuery = useQuery({
    queryKey: ["recruiter-application", context.data?.user.id, companyId, applicationId],
    queryFn: ({ signal }) => {
      if (applicationId === undefined) throw new Error("A valid application ID is required.");
      return getRecruiterApplication(applicationId, signal);
    },
    enabled: applicationId !== undefined && companyId !== undefined,
  });

  if (applicationId === undefined) return <NotFound />;
  if (applicationQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading application…</p>;
  }
  if (applicationQuery.isError) {
    const notFound = applicationQuery.error instanceof ApiError && applicationQuery.error.status === 404;
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">
          {notFound ? "We couldn’t find this application." : "We couldn’t load this application."}
        </p>
        {!notFound && <Button variant="outline" onClick={() => void applicationQuery.refetch()}>Retry</Button>}
      </div>
    );
  }
  const application = applicationQuery.data;
  if (!application) return <NotFound />;
  const candidate = application.candidate;

  return (
    <div className="max-w-xl mx-auto space-y-8">
      <PageHeader
        title="Final Hiring Decision"
        eyebrow={`${candidate.name} · ${application.job.title}`}
        actions={
          <Button variant="ghost" size="icon" onClick={() => setLocation(`/recruiter/applications/${application.id}`)} aria-label="Back to application">
            <ArrowLeft size={18} />
          </Button>
        }
      />

      <ViewfinderCard className="p-6">
        <div className="flex items-center gap-4 mb-5 pb-5 border-b border-border/60">
          <Avatar className="w-16 h-16 shrink-0">
            <AvatarImage src={candidate.avatarUrl ?? ""} alt={candidate.name} />
            <AvatarFallback className="bg-gradient-to-br from-primary to-secondary text-primary-foreground font-semibold text-xl">
              {candidate.name.substring(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <h2 className="text-[19px] font-semibold text-foreground tracking-[-0.01em]">{candidate.name}</h2>
            <p className="text-[13.5px] text-muted-foreground">{candidate.headline ?? "Candidate"}</p>
            <div className="flex items-center gap-2 mt-2">
              <StatusBadge status={application.status} />
              <StatusBadge status={application.stage} />
            </div>
          </div>
          {application.aiScore != null && (
            <div className="flex items-center gap-2">
              <AITag />
              <MatchScoreBadge score={application.aiScore} size="sm" />
            </div>
          )}
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold">AI assessment</h3>
          <p className="text-sm text-muted-foreground">{application.aiSummary ?? "No assessment is available."}</p>
          {application.rejectionReason && (
            <p className="text-sm text-muted-foreground">Previous decision: {application.rejectionReason}</p>
          )}
        </div>
      </ViewfinderCard>

      <p className="text-sm text-muted-foreground">
        Final decisions and offer delivery are not yet supported by the backend. No decision has been recorded.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Button data-testid="btn-extend-offer" variant="outline" disabled title="Offer workflow is not yet available." className="gap-2">
          <Gift size={16} /> Extend Offer
        </Button>
        <Button data-testid="btn-reject" variant="outline" disabled title="Final decision workflow is not yet available." className="gap-2">
          <Mail size={16} /> Send Rejection
        </Button>
      </div>
    </div>
  );
}
