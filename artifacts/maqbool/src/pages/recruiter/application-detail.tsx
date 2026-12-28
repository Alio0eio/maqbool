import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { ApiError } from "@workspace/api-client-react";
import { ArrowLeft, FileText } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/badges";
import { Button } from "@workspace/design-system/button";
import { Card, CardContent } from "@workspace/design-system/card";
import { Badge } from "@workspace/design-system/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { Textarea } from "@workspace/design-system/textarea";
import { getRecruiterApplication, useRecruiterContext } from "@/lib/recruiter-api";
import { useRecruiterApplicationStatusMutation } from "@/lib/recruiter-api";
import {
  createRecruiterOffer,
  getRecruiterOffers,
  getRecruiterOffer,
  recruiterOfferQueryKey,
  recruiterOffersQueryKey,
  sendRecruiterOffer,
  updateRecruiterOffer,
  withdrawRecruiterOffer,
  type Offer,
} from "@/lib/workflow-api";
import type { CreateOfferInput, UpdateDraftOfferInput } from "@workspace/api-zod/offers";
import NotFound from "@/pages/not-found";

const NEXT_STATUS: Record<string, string[]> = {
  applied: ["reviewing", "rejected"],
  reviewing: ["shortlisted", "rejected"],
  shortlisted: ["interviewing", "rejected"],
  interviewing: ["rejected"],
};

const EMPTY_OFFER_FORM = {
  salary: "",
  currency: "USD",
  employmentType: "full_time" as CreateOfferInput["employmentType"],
  proposedStartDate: "",
  expiresAt: "",
  message: "",
};

export default function RecruiterApplicationDetail() {
  const params = useParams<{ id: string }>();
  const parsedId = Number(params.id);
  const applicationId = Number.isSafeInteger(parsedId) && parsedId > 0 ? parsedId : undefined;
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const userId = context.data?.user.id;
  const canManageOffers = context.data?.activeCompany?.capabilities.includes("offers.manage") ?? false;
  const canManageApplications = context.data?.activeCompany?.capabilities.includes("applications.manage") ?? false;
  const [offerForm, setOfferForm] = useState(EMPTY_OFFER_FORM);
  const [offerFormError, setOfferFormError] = useState<string | null>(null);
  const applicationQuery = useQuery({
    queryKey: ["recruiter-application", context.data?.user.id, companyId, applicationId],
    queryFn: ({ signal }) => {
      if (applicationId === undefined) throw new Error("A valid application ID is required.");
      return getRecruiterApplication(applicationId, signal);
    },
    enabled: applicationId !== undefined && companyId !== undefined,
    retry: 1,
  });
  const offersQuery = useQuery({
    queryKey: recruiterOffersQueryKey(userId ?? 0, applicationId ?? 0),
    queryFn: ({ signal }) => getRecruiterOffers(applicationId!, signal),
    enabled: applicationId !== undefined && userId !== undefined && canManageOffers,
  });
  const listedActiveOffer = offersQuery.data?.find((offer) => offer.status === "draft" || offer.status === "sent");
  const offerDetailQuery = useQuery({
    queryKey: recruiterOfferQueryKey(userId ?? 0, listedActiveOffer?.id ?? 0),
    queryFn: ({ signal }) => getRecruiterOffer(listedActiveOffer!.id, signal),
    enabled: listedActiveOffer !== undefined && userId !== undefined && canManageOffers,
  });
  const statusMutation = useRecruiterApplicationStatusMutation();
  const refreshOfferData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["recruiter-application"] }),
      queryClient.invalidateQueries({ queryKey: ["recruiter-applications"] }),
      queryClient.invalidateQueries({ queryKey: ["recruiter-dashboard"] }),
      queryClient.invalidateQueries({ queryKey: recruiterOffersQueryKey(userId ?? 0, applicationId ?? 0) }),
      queryClient.invalidateQueries({ queryKey: ["recruiter-offer", userId ?? 0] }),
    ]);
  };
  const createOfferMutation = useMutation({
    mutationFn: (terms: CreateOfferInput) => createRecruiterOffer(applicationId!, terms),
    onSuccess: refreshOfferData,
  });
  const updateOfferMutation = useMutation({
    mutationFn: ({ offerId, terms }: { offerId: number; terms: UpdateDraftOfferInput }) =>
      updateRecruiterOffer(offerId, terms),
    onSuccess: refreshOfferData,
  });
  const sendOfferMutation = useMutation({ mutationFn: sendRecruiterOffer, onSuccess: refreshOfferData });
  const withdrawOfferMutation = useMutation({ mutationFn: withdrawRecruiterOffer, onSuccess: refreshOfferData });
  const offerBusy = createOfferMutation.isPending || updateOfferMutation.isPending
    || sendOfferMutation.isPending || withdrawOfferMutation.isPending;
  const activeDraft = offerDetailQuery.data?.status === "draft" ? offerDetailQuery.data : undefined;
  const activeSentOffer = offerDetailQuery.data?.status === "sent" ? offerDetailQuery.data : undefined;

  useEffect(() => {
    if (!activeDraft) {
      setOfferForm(EMPTY_OFFER_FORM);
      return;
    }
    setOfferForm({
      salary: activeDraft.salary ?? "",
      currency: activeDraft.currency ?? "",
      employmentType: activeDraft.employmentType,
      proposedStartDate: activeDraft.proposedStartDate ?? "",
      expiresAt: activeDraft.expiresAt ? new Date(activeDraft.expiresAt).toISOString().slice(0, 16) : "",
      message: activeDraft.message ?? "",
    });
  }, [activeDraft]);

  function offerTerms(): CreateOfferInput | null {
    const salary = offerForm.salary.trim() ? Number(offerForm.salary) : null;
    if (salary !== null && (!Number.isFinite(salary) || salary < 0)) {
      setOfferFormError("Enter a valid non-negative salary.");
      return null;
    }
    let expiresAt: string | null = null;
    if (offerForm.expiresAt) {
      const expiration = new Date(offerForm.expiresAt);
      if (Number.isNaN(expiration.getTime())) {
        setOfferFormError("Enter a valid expiration date.");
        return null;
      }
      expiresAt = expiration.toISOString();
    }
    setOfferFormError(null);
    return {
      salary,
      currency: offerForm.currency.trim() ? offerForm.currency.trim().toUpperCase() : null,
      employmentType: offerForm.employmentType,
      proposedStartDate: offerForm.proposedStartDate || null,
      expiresAt,
      message: offerForm.message.trim() || null,
    };
  }

  function saveOffer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (offerBusy) return;
    const terms = offerTerms();
    if (!terms) return;
    if (activeDraft) {
      updateOfferMutation.mutate({ offerId: activeDraft.id, terms });
    } else if (application) {
      createOfferMutation.mutate(terms);
    }
  }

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
  const nextStatuses = NEXT_STATUS[application.status] ?? [];

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <PageHeader
        title={candidate.name}
        eyebrow={`${application.job.title} · Application #${application.id}`}
        description={`${application.company.name} · Applied ${new Date(application.createdAt).toLocaleDateString()}`}
        actions={
          <Button variant="outline" onClick={() => setLocation(`/recruiter/jobs/${application.job.id}/applicants`)}>
            <ArrowLeft className="w-4 h-4 mr-2" /> Applicants
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
        <div className="space-y-6">
          <Card>
            <CardContent className="p-6">
              <div className="flex items-start gap-4">
                <Avatar className="w-14 h-14">
                  <AvatarImage src={candidate.avatarUrl ?? ""} alt={candidate.name} />
                  <AvatarFallback>{candidate.name.substring(0, 2).toUpperCase()}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <h2 className="text-lg font-semibold">{candidate.name}</h2>
                  <p className="text-sm text-muted-foreground">{candidate.headline ?? "Candidate"}</p>
                  <p className="text-sm text-muted-foreground">{candidate.location ?? "Location not provided"}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {candidate.skills.map((skill) => <Badge key={skill} variant="subtle">{skill}</Badge>)}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <StatusBadge status={application.status} />
                  <StatusBadge status={application.stage} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-4 p-6">
              <h2 className="font-semibold">Application</h2>
              {application.aiScore != null && <p className="text-sm">Match score: <strong>{application.aiScore}</strong></p>}
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                {application.aiSummary ?? "No assessment is available."}
              </p>
              {application.coverLetter && (
                <section className="border-t border-border/60 pt-4">
                  <h3 className="mb-2 text-sm font-medium">Cover letter</h3>
                  <p className="whitespace-pre-wrap text-sm text-muted-foreground">{application.coverLetter}</p>
                </section>
              )}
              {application.notes && (
                <section className="border-t border-border/60 pt-4">
                  <h3 className="mb-2 text-sm font-medium">Recruiter notes</h3>
                  <p className="whitespace-pre-wrap text-sm text-muted-foreground">{application.notes}</p>
                </section>
              )}
              {application.resumeUrl && (
                <a
                  href={`${(import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/+$/, "")}${application.resumeUrl.replace(/^\/api(?=\/)/, "")}`}
                  className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted"
                >
                  <FileText className="h-4 w-4" /> Open protected resume
                </a>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-4 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold">Application status</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Successful transitions notify the candidate through the Inbox.
                  </p>
                </div>
                {canManageApplications && nextStatuses.length > 0 && (
                  <div className="flex gap-2">
                    <select
                      aria-label="Next application status"
                      className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                      value=""
                      onChange={(event) => {
                        if (event.target.value) {
                          statusMutation.mutate({ applicationId: application.id, status: event.target.value });
                          event.target.value = "";
                        }
                      }}
                      disabled={statusMutation.isPending}
                    >
                      <option value="">Change status…</option>
                      {nextStatuses.map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
                    </select>
                  </div>
                )}
              </div>
              {statusMutation.isError && (
                <p role="alert" className="text-sm text-destructive">
                  Status update failed. {statusMutation.error instanceof Error ? statusMutation.error.message : "Please try again."}
                </p>
              )}
              {statusMutation.isPending && <p role="status" className="text-sm text-muted-foreground">Updating status…</p>}
              <div className="border-t border-border/60 pt-4">
                <h3 className="mb-3 text-sm font-medium">Status history</h3>
                {application.events.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No status events recorded yet.</p>
                ) : (
                  <ol className="space-y-3">
                    {application.events.map((event) => (
                      <li key={event.id} className="flex items-start justify-between gap-4 text-sm">
                        <div>
                          <p className="font-medium">
                            {event.previousStatus
                              ? `${event.previousStatus.replaceAll("_", " ")} → ${event.newStatus?.replaceAll("_", " ") ?? event.type.replaceAll("_", " ")}`
                              : event.type.replaceAll("_", " ")}
                          </p>
                          <p className="text-xs text-muted-foreground">{event.actorName}</p>
                        </div>
                        <time dateTime={event.createdAt} className="shrink-0 text-xs text-muted-foreground">
                          {new Date(event.createdAt).toLocaleString()}
                        </time>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </CardContent>
          </Card>

          {canManageOffers && (
            <Card>
              <CardContent className="space-y-4 p-6">
                <div>
                  <h2 className="font-semibold">Offers</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Draft and send authorized offer terms for this application.</p>
                </div>
                {offersQuery.isPending ? (
                  <p role="status" className="text-sm text-muted-foreground">Loading offers…</p>
                ) : offersQuery.isError ? (
                  <div className="space-y-2">
                    <p role="alert" className="text-sm text-destructive">
                      Unable to load offers. {offersQuery.error instanceof Error ? offersQuery.error.message : "Please try again."}
                    </p>
                    <Button variant="outline" onClick={() => void offersQuery.refetch()}>Retry</Button>
                  </div>
                ) : offerDetailQuery.isPending && listedActiveOffer ? (
                  <p role="status" className="text-sm text-muted-foreground">Loading offer details…</p>
                ) : offerDetailQuery.isError ? (
                  <div className="space-y-2">
                    <p role="alert" className="text-sm text-destructive">
                      Unable to load offer details. {offerDetailQuery.error instanceof Error ? offerDetailQuery.error.message : "Please try again."}
                    </p>
                    <Button variant="outline" onClick={() => void offerDetailQuery.refetch()}>Retry</Button>
                  </div>
                ) : (
                  <>
                    {(offersQuery.data ?? []).length > 0 && (
                      <ul className="space-y-2">
                        {(offersQuery.data ?? []).map((offer: Offer) => (
                          <li key={offer.id} className="rounded-xl border border-border/70 p-3 text-sm">
                            <div className="flex items-center justify-between gap-3">
                              <StatusBadge status={offer.status} />
                              <span className="text-muted-foreground">
                                {offer.salary ? `${offer.currency ?? ""} ${offer.salary}`.trim() : "Salary not specified"}
                              </span>
                            </div>
                            {offer.message && <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{offer.message}</p>}
                            {offer.candidateResponseMessage && (
                              <p className="mt-2 text-muted-foreground">Candidate response: {offer.candidateResponseMessage}</p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {activeSentOffer && (
                      <Button
                        variant="outline"
                        disabled={offerBusy}
                        onClick={() => withdrawOfferMutation.mutate(activeSentOffer.id)}
                      >
                        Withdraw sent offer
                      </Button>
                    )}
                    {application.status !== "offered" && !activeSentOffer
                      && ["applied", "reviewing", "shortlisted", "interviewing"].includes(application.status) && (
                      <form className="space-y-3 border-t border-border/60 pt-4" onSubmit={saveOffer}>
                        <h3 className="text-sm font-medium">{activeDraft ? "Edit draft offer" : "Create draft offer"}</h3>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label className="space-y-1 text-sm">
                            <span>Salary</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={offerForm.salary}
                              onChange={(event) => setOfferForm({ ...offerForm, salary: event.target.value })}
                              className="h-10 w-full rounded-md border border-input bg-background px-3"
                            />
                          </label>
                          <label className="space-y-1 text-sm">
                            <span>Currency</span>
                            <input
                              maxLength={3}
                              value={offerForm.currency}
                              onChange={(event) => setOfferForm({ ...offerForm, currency: event.target.value })}
                              className="h-10 w-full rounded-md border border-input bg-background px-3"
                            />
                          </label>
                          <label className="space-y-1 text-sm">
                            <span>Employment type</span>
                            <select
                              value={offerForm.employmentType}
                              onChange={(event) => setOfferForm({ ...offerForm, employmentType: event.target.value as CreateOfferInput["employmentType"] })}
                              className="h-10 w-full rounded-md border border-input bg-background px-3"
                            >
                              {["full_time", "part_time", "contract", "internship"].map((type) => (
                                <option key={type} value={type}>{type.replaceAll("_", " ")}</option>
                              ))}
                            </select>
                          </label>
                          <label className="space-y-1 text-sm">
                            <span>Proposed start date</span>
                            <input
                              type="date"
                              value={offerForm.proposedStartDate}
                              onChange={(event) => setOfferForm({ ...offerForm, proposedStartDate: event.target.value })}
                              className="h-10 w-full rounded-md border border-input bg-background px-3"
                            />
                          </label>
                          <label className="space-y-1 text-sm sm:col-span-2">
                            <span>Expiration</span>
                            <input
                              type="datetime-local"
                              value={offerForm.expiresAt}
                              onChange={(event) => setOfferForm({ ...offerForm, expiresAt: event.target.value })}
                              className="h-10 w-full rounded-md border border-input bg-background px-3"
                            />
                          </label>
                        </div>
                        <Textarea
                          aria-label="Offer message"
                          placeholder="Optional message"
                          value={offerForm.message}
                          onChange={(event) => setOfferForm({ ...offerForm, message: event.target.value })}
                        />
                        {offerFormError && <p role="alert" className="text-sm text-destructive">{offerFormError}</p>}
                        {(createOfferMutation.isError || updateOfferMutation.isError
                          || sendOfferMutation.isError || withdrawOfferMutation.isError) && (
                          <p role="alert" className="text-sm text-destructive">
                            Offer operation failed. {
                              (createOfferMutation.error ?? updateOfferMutation.error
                                ?? sendOfferMutation.error ?? withdrawOfferMutation.error) instanceof Error
                                ? (createOfferMutation.error ?? updateOfferMutation.error
                                  ?? sendOfferMutation.error ?? withdrawOfferMutation.error)?.message
                                : "Please try again."
                            }
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" disabled={offerBusy}>
                            {offerBusy ? "Saving…" : activeDraft ? "Save draft" : "Create draft"}
                          </Button>
                          {activeDraft && (
                            <Button
                              type="button"
                              variant="outline"
                              disabled={offerBusy}
                              onClick={() => sendOfferMutation.mutate(activeDraft.id)}
                            >
                              Send offer
                            </Button>
                          )}
                        </div>
                      </form>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <Card>
          <CardContent className="space-y-4 p-6">
            <h2 className="font-semibold">Candidate profile</h2>
            <p className="text-sm">{candidate.email}</p>
            {candidate.phone && <p className="text-sm">{candidate.phone}</p>}
            {candidate.summary && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{candidate.summary}</p>}
            {candidate.experience && (
              <section className="border-t border-border/60 pt-4">
                <h3 className="mb-2 text-sm font-medium">Experience</h3>
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">{candidate.experience}</p>
              </section>
            )}
            {candidate.education && (
              <section className="border-t border-border/60 pt-4">
                <h3 className="mb-2 text-sm font-medium">Education</h3>
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">{candidate.education}</p>
              </section>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
