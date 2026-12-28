import { useState } from "react";
import { Link } from "wouter";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ApiError } from "@workspace/api-client-react";
import { ArrowRight, Users } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { ViewfinderCard } from "@/components/shared/viewfinder-card";
import { StatusBadge } from "@/components/shared/badges";
import { CardContent } from "@workspace/design-system/card";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { Button } from "@workspace/design-system/button";
import { getRecruiterApplications, useRecruiterContext } from "@/lib/recruiter-api";
import {
  getRecruiterOffers,
  recruiterOffersQueryKey,
} from "@/lib/workflow-api";

const PAGE_SIZE = 20;

export default function RecruiterOffers() {
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const userId = context.data?.user.id;
  const canManageOffers = context.data?.activeCompany?.capabilities.includes("offers.manage") ?? false;
  const [page, setPage] = useState(1);
  const applicationsQuery = useQuery({
    queryKey: ["recruiter-applications", userId, companyId, "offer-history-applications", { page, limit: PAGE_SIZE }],
    queryFn: ({ signal }) => getRecruiterApplications({ page, limit: PAGE_SIZE }, signal),
    enabled: companyId !== undefined && canManageOffers,
  });
  const applications = applicationsQuery.data?.applications ?? [];
  const offerQueries = useQueries({
    queries: applications.map((application) => ({
      queryKey: recruiterOffersQueryKey(userId ?? 0, application.id),
      queryFn: ({ signal }: { signal: AbortSignal }) => getRecruiterOffers(application.id, signal),
      enabled: canManageOffers && userId !== undefined,
    })),
  });

  if (!canManageOffers && context.data?.activeCompany) {
    return <p role="alert" className="py-12 text-center text-sm text-destructive">Your company role does not have permission to manage offers.</p>;
  }
  if (applicationsQuery.isPending || offerQueries.some((query) => query.isPending)) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading offers…</p>;
  }
  const failedOfferQuery = offerQueries.find((query) => query.isError);
  if (applicationsQuery.isError || failedOfferQuery) {
    const error = applicationsQuery.error ?? failedOfferQuery?.error;
    const message = error instanceof ApiError || error instanceof Error ? error.message : "Please try again.";
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">We couldn’t load offers. {message}</p>
        <Button variant="outline" onClick={() => {
          void applicationsQuery.refetch();
          for (const query of offerQueries) if (query.isError) void query.refetch();
        }}>Retry</Button>
      </div>
    );
  }

  const offerRows = applications.flatMap((application, index) =>
    (offerQueries[index]?.data ?? []).map((offer) => ({ application, offer })),
  );
  const totalPages = applicationsQuery.data?.pagination.totalPages ?? 0;
  const totalApplications = applicationsQuery.data?.pagination.total ?? 0;

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PageHeader
        title="Offers"
        eyebrow={`${offerRows.length} offer${offerRows.length === 1 ? "" : "s"} on this page`}
        description="Review current and past offer terms. Create and manage offers from an application."
      />

      {offerRows.length > 0 ? (
        <div className="grid gap-3">
          {offerRows.map(({ application, offer }) => (
            <ViewfinderCard key={offer.id}>
              <CardContent className="p-5 flex flex-col gap-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <Avatar className="w-12 h-12">
                    <AvatarImage src={application.candidate.avatarUrl ?? ""} alt={application.candidate.name} />
                    <AvatarFallback>{application.candidate.name.substring(0, 2).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-semibold truncate">{application.candidate.name}</h2>
                    <p className="text-[13px] text-muted-foreground truncate">{application.job.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {offer.salary ? `${offer.currency ?? ""} ${offer.salary}`.trim() : "Compensation not specified"}
                      {offer.expiresAt ? ` · Expires ${new Date(offer.expiresAt).toLocaleDateString()}` : ""}
                    </p>
                    {offer.candidateResponseMessage && (
                      <p className="mt-1 text-xs text-muted-foreground">Candidate response: {offer.candidateResponseMessage}</p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={offer.status} />
                  <Link href={`/recruiter/applications/${application.id}`}>
                    <Button variant="outline" size="sm" className="gap-1.5">
                      Application <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </ViewfinderCard>
          ))}
        </div>
      ) : (
        <EmptyState icon={Users} title="No offers yet" description="Offers you create for applications will appear here." />
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border/60 pt-4">
          <p className="text-sm text-muted-foreground">Application page {page} of {totalPages} · {totalApplications} applications</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}
