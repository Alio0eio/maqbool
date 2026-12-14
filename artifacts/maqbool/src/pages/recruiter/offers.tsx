import { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@workspace/api-client-react";
import { Award, Users, ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { ViewfinderCard } from "@/components/shared/viewfinder-card";
import { StatusBadge } from "@/components/shared/badges";
import { CardContent } from "@workspace/design-system/card";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { Button } from "@workspace/design-system/button";
import { getRecruiterApplications, useRecruiterContext } from "@/lib/recruiter-api";

const PAGE_SIZE = 20;

export default function RecruiterOffers() {
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const [page, setPage] = useState(1);
  const offersQuery = useQuery({
    queryKey: ["recruiter-applications", context.data?.user.id, companyId, "offers", { page, limit: PAGE_SIZE }],
    queryFn: ({ signal }) => getRecruiterApplications({ page, limit: PAGE_SIZE, status: "offered" }, signal),
    enabled: companyId !== undefined,
  });
  const offers = offersQuery.data?.applications ?? [];
  const total = offersQuery.data?.pagination.total ?? 0;
  const totalPages = offersQuery.data?.pagination.totalPages ?? 0;

  if (offersQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading offers…</p>;
  }
  if (offersQuery.isError) {
    const message = offersQuery.error instanceof ApiError || offersQuery.error instanceof Error
      ? offersQuery.error.message
      : "Please try again.";
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">We couldn’t load offers. {message}</p>
        <Button variant="outline" onClick={() => void offersQuery.refetch()}>Retry</Button>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PageHeader
        title="Offers"
        eyebrow={`${total} application${total === 1 ? "" : "s"} at offer stage`}
        description="Review applications currently marked as offered."
        actions={<Button disabled title="Offer details and delivery are not yet supported by the backend."><Award className="w-4 h-4 mr-2" /> Create Offer</Button>}
      />

      <p className="text-sm text-muted-foreground">
        Offer amounts, expiry dates, delivery, and withdrawal actions are not available until the offer service is implemented.
      </p>

      {offers.length > 0 ? (
        <div className="grid gap-3">
          {offers.map((application) => (
            <ViewfinderCard key={application.id}>
              <CardContent className="p-5 flex flex-col gap-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <Avatar className="w-12 h-12">
                    <AvatarImage src={application.candidate.avatarUrl ?? ""} alt={application.candidate.name} />
                    <AvatarFallback>{application.candidate.name.substring(0, 2).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-semibold truncate">{application.candidate.name}</h2>
                    <p className="text-[13px] text-muted-foreground truncate">{application.job.title}</p>
                    <p className="text-xs text-muted-foreground">Applied {new Date(application.createdAt).toLocaleDateString()}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={application.status} />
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
        <EmptyState icon={Users} title="No current offers" description="Applications marked as offered will appear here." />
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border/60 pt-4">
          <p className="text-sm text-muted-foreground">Page {page} of {totalPages} · {total} offers</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}
