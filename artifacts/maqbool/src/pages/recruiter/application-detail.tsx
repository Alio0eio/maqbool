import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { ApiError } from "@workspace/api-client-react";
import { ArrowLeft, FileText } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/badges";
import { Button } from "@workspace/design-system/button";
import { Card, CardContent } from "@workspace/design-system/card";
import { Badge } from "@workspace/design-system/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { getRecruiterApplication, useRecruiterContext } from "@/lib/recruiter-api";
import NotFound from "@/pages/not-found";

export default function RecruiterApplicationDetail() {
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
    retry: 1,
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
