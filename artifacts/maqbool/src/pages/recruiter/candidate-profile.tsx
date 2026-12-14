import { useLocation, useParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '@workspace/api-client-react';
import { ArrowLeft, MapPin, Linkedin, Github, Mail, Calendar } from 'lucide-react';
import { MatchScoreBadge, AITag } from '@/components/shared/badges';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@workspace/design-system/button';
import { Badge } from '@workspace/design-system/badge';
import { Card } from '@workspace/design-system/card';
import { Avatar, AvatarFallback, AvatarImage } from '@workspace/design-system/avatar';
import { getRecruiterCandidate, useRecruiterContext } from '@/lib/recruiter-api';
import NotFound from '@/pages/not-found';

export default function CandidateProfile() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const parsedId = Number(params.id);
  const candidateId = Number.isSafeInteger(parsedId) && parsedId > 0 ? parsedId : undefined;
  const recruiterContext = useRecruiterContext();
  const companyId = recruiterContext.data?.activeCompany?.id;
  const candidateQuery = useQuery({
    queryKey: ['recruiter-candidate', recruiterContext.data?.user.id, companyId, candidateId],
    queryFn: ({ signal }) => {
      if (candidateId === undefined) throw new Error('A valid candidate ID is required.');
      return getRecruiterCandidate(candidateId, signal);
    },
    enabled: candidateId !== undefined && companyId !== undefined,
    retry: 1,
  });
  if (candidateId === undefined) return <NotFound />;

  if (candidateQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading candidate…</p>;
  }
  if (candidateQuery.isError) {
    const notFound = candidateQuery.error instanceof ApiError && candidateQuery.error.status === 404;
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">
          {notFound ? "We couldn’t find this candidate." : "We couldn’t load this candidate."}
        </p>
        {!notFound && <Button variant="outline" onClick={() => void candidateQuery.refetch()}>Retry</Button>}
      </div>
    );
  }

  const candidate = candidateQuery.data;
  if (!candidate) return <NotFound />;
  const application = candidate.applications[0];
  const aiScore = application?.aiScore;
  const stageLabel = application ? application.stage.charAt(0).toUpperCase() + application.stage.slice(1) : '';
  const eyebrow = application
    ? `${stageLabel} · Applied ${new Date(application.appliedAt).toLocaleDateString()}`
    : `${candidate.yearsOfExperience ?? "—"} yrs experience`;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Candidate Profile"
        eyebrow={eyebrow}
        actions={
          <div className="flex items-center gap-2">
            <Button
              data-testid="btn-back"
              variant="ghost"
              size="icon"
              onClick={() => setLocation('/recruiter/candidates')}
              aria-label="Back to candidates"
            >
              <ArrowLeft className="w-[18px] h-[18px]" />
            </Button>
            <Button
              data-testid="btn-schedule-interview"
              variant="outline"
              onClick={() => setLocation('/recruiter/interviews')}
            >
              <Calendar className="w-[15px] h-[15px]" /> Schedule Interview
            </Button>
            <Button
              data-testid="btn-send-offer"
              onClick={() => setLocation('/recruiter/offers')}
            >
              <Mail className="w-[15px] h-[15px]" /> Send Offer
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Profile card */}
        <div className="space-y-4">
          <Card className="p-5 overflow-hidden relative">
            <div aria-hidden className="absolute inset-x-0 top-0 h-20 bg-gradient-to-br from-primary/[0.12] to-secondary/[0.08]" />
            <div className="relative flex flex-col items-center text-center mb-4">
              <Avatar className="w-24 h-24 mb-3 ring-4 ring-white shadow-[0_8px_24px_-8px_hsl(var(--primary)/0.5)]">
                <AvatarImage src={candidate.avatarUrl || ""} alt={candidate.name} />
                <AvatarFallback className="bg-gradient-to-br from-primary to-secondary text-primary-foreground font-semibold text-2xl">
                  {candidate.name.substring(0, 2).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <h2 className="text-[18px] font-semibold text-foreground tracking-[-0.01em]">{candidate.name}</h2>
              <p className="text-[13.5px] text-muted-foreground">{candidate.headline ?? "Candidate"}</p>
              <div className="flex items-center gap-1 mt-1 text-[13px] text-muted-foreground">
                <MapPin className="w-3.5 h-3.5" /> {candidate.location ?? "Location not provided"}
              </div>
            </div>

            {aiScore != null && (
              <div className="flex items-center justify-center gap-3 py-3 bg-info/[0.05] rounded-[10px] mb-4">
                <MatchScoreBadge score={aiScore} size="lg" />
                <div>
                  <div className="text-[12px] font-semibold text-foreground flex items-center gap-1"><AITag /></div>
                  <div className="text-[12px] text-muted-foreground mt-0.5">AI match score</div>
                </div>
              </div>
            )}

            <div className="space-y-2 text-[13.5px]">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Experience</span>
                <span className="font-medium text-foreground">{candidate.yearsOfExperience ?? "—"} years</span>
              </div>
              {candidate.availability && <div className="flex justify-between">
                <span className="text-muted-foreground">Availability</span>
                <span className="font-medium text-success capitalize">{candidate.availability}</span>
              </div>}
            </div>

            <div className="flex gap-2 mt-4">
              {candidate.linkedinUrl && (
                <a href={candidate.linkedinUrl} target="_blank" rel="noreferrer"
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-border/70 rounded-[9px] text-[12.5px] font-medium text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors"
                >
                  <Linkedin className="w-3.5 h-3.5" /> LinkedIn
                </a>
              )}
              {candidate.githubUrl && (
                <a href={candidate.githubUrl} target="_blank" rel="noreferrer"
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-border/70 rounded-[9px] text-[12.5px] font-medium text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors"
                >
                  <Github className="w-3.5 h-3.5" /> GitHub
                </a>
              )}
            </div>
          </Card>

        </div>

        {/* Right: Detail */}
        <div className="lg:col-span-2 space-y-4">
          {/* Summary */}
          <Card className="p-5">
            <h3 className="text-[15px] font-semibold text-foreground tracking-[-0.01em] mb-3">Summary</h3>
            <p className="text-[13.5px] text-muted-foreground leading-relaxed">{candidate.summary || 'No summary provided.'}</p>
            {application?.aiSummary && (
              <div className="mt-4 bg-info/[0.05] rounded-[10px] p-3">
                <div className="flex items-center gap-1.5 mb-1"><AITag>AI Assessment</AITag></div>
                <p className="text-[12.5px] text-foreground/90 leading-relaxed">{application.aiSummary}</p>
              </div>
            )}
          </Card>

          {/* Skills */}
          <Card className="p-5">
            <h3 className="text-[15px] font-semibold text-foreground tracking-[-0.01em] mb-3">Skills</h3>
            <div className="flex flex-wrap gap-2">
              {(candidate.skills ?? []).map(skill => (
                <Badge key={skill} variant="secondary">{skill}</Badge>
              ))}
            </div>
          </Card>

          {/* Experience */}
          {candidate.experience && (
            <Card className="p-5">
              <h3 className="text-[15px] font-semibold text-foreground tracking-[-0.01em] mb-3">Work Experience</h3>
              <p className="text-[13.5px] text-muted-foreground whitespace-pre-wrap">{candidate.experience}</p>
            </Card>
          )}

          {/* Education */}
          {candidate.education && (
            <Card className="p-5">
              <h3 className="text-[15px] font-semibold text-foreground tracking-[-0.01em] mb-3">Education</h3>
              <p className="text-[13.5px] text-muted-foreground whitespace-pre-wrap">{candidate.education}</p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
