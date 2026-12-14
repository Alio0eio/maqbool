import { useQuery } from '@tanstack/react-query';
import { useLocation, useParams } from 'wouter';
import { ApiError } from '@workspace/api-client-react';
import { useForm } from 'react-hook-form';
import { ArrowLeft, Send, Calendar, Clock } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@workspace/design-system/avatar';
import { Card, CardContent } from '@workspace/design-system/card';
import { Button } from '@workspace/design-system/button';
import { Input } from '@workspace/design-system/input';
import { Label } from '@workspace/design-system/label';
import { Textarea } from '@workspace/design-system/textarea';
import { PageHeader } from '@/components/shared/page-header';
import { cn } from '@workspace/design-system/utils';
import { getRecruiterApplication, useRecruiterContext } from '@/lib/recruiter-api';
import NotFound from '@/pages/not-found';

const DEFAULT_NOTE = 'Hi {candidate_name},\n\nWe would like to learn more about your experience. We will share the interview details once the invitation is ready.\n\nBest,\nRecruiting Team';

// A week out from "today" — a sane, always-in-the-future default rather than
// a hardcoded date that silently drifts into the past.
const DEFAULT_DEADLINE = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const TODAY = new Date().toISOString().slice(0, 10);

interface InvitationFormValues {
  note: string;
  deadline: string;
}

export default function SendInvitations() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const parsedId = Number(params.id);
  const applicationId = Number.isSafeInteger(parsedId) && parsedId > 0 ? parsedId : undefined;
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const applicationQuery = useQuery({
    queryKey: ['recruiter-application', context.data?.user.id, companyId, applicationId],
    queryFn: ({ signal }) => {
      if (applicationId === undefined) throw new Error('A valid application ID is required.');
      return getRecruiterApplication(applicationId, signal);
    },
    enabled: applicationId !== undefined && companyId !== undefined,
  });

  const {
    register,
    watch,
    formState: { errors },
  } = useForm<InvitationFormValues>({
    defaultValues: { note: DEFAULT_NOTE, deadline: DEFAULT_DEADLINE },
  });

  const noteValue = watch('note');
  const deadlineValue = watch('deadline');

  if (applicationId === undefined) return <NotFound />;
  if (applicationQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading applicant…</p>;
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
  const selectedCandidate = application.candidate;

  return (
    <div className="max-w-2xl mx-auto pb-12 space-y-6">
      <PageHeader
        sticky
        title="Send Interview Invitations"
        eyebrow={`${selectedCandidate.name} · ${application.job.title}`}
        actions={
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setLocation('/recruiter/interviews')}
            aria-label="Back to interviews"
          >
            <ArrowLeft size={18} />
          </Button>
        }
      />

      {/* Recipients */}
      <Card>
        <CardContent className="p-5">
          <h2 className="text-[15px] font-semibold text-foreground tracking-[-0.01em] mb-3">Recipient</h2>
          <div className="space-y-1">
              <div data-testid={`recipient-${selectedCandidate.id}`} className="flex items-center gap-3 py-2.5 border-b border-border/60 last:border-0">
                <Avatar className="w-8 h-8 shrink-0">
                  <AvatarImage src={selectedCandidate.avatarUrl ?? ""} alt={selectedCandidate.name} />
                  <AvatarFallback className="bg-gradient-to-br from-primary to-secondary text-primary-foreground font-semibold text-xs">
                    {selectedCandidate.name.substring(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <div className="text-[13.5px] font-medium text-foreground truncate">{selectedCandidate.name}</div>
                  <div className="text-[12px] text-muted-foreground truncate">{selectedCandidate.email}</div>
                </div>
                <span className="text-[12px] text-success font-medium shrink-0">{selectedCandidate.availability ?? ""}</span>
              </div>
          </div>
        </CardContent>
      </Card>

      <form onSubmit={(event) => event.preventDefault()} className="space-y-6">
        {/* Interview details */}
        <Card>
          <CardContent className="p-5">
            <h2 className="text-[15px] font-semibold text-foreground tracking-[-0.01em] mb-3">Interview Details</h2>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="input-deadline">Deadline *</Label>
                <div className="relative">
                  <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <Input
                    id="input-deadline"
                    type="date"
                    className={cn('pl-9', errors.deadline && 'border-destructive')}
                    {...register('deadline', {
                      required: 'A deadline is required.',
                      validate: (v) => v >= TODAY || 'Deadline must be today or later.',
                    })}
                  />
                </div>
                {errors.deadline && <p className="text-[12px] text-destructive mt-1">{errors.deadline.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="input-questions">Questions</Label>
                <div className="relative">
                  <Clock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <Input id="input-questions" value="Not configured" readOnly className="pl-9 text-muted-foreground font-mono" />
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Message */}
        <Card>
          <CardContent className="p-5">
            <h2 className="text-[15px] font-semibold text-foreground tracking-[-0.01em] mb-3">Personal Message</h2>
            <Textarea
              data-testid="input-note"
              rows={8}
              className={cn('resize-none', errors.note && 'border-destructive')}
              {...register('note', {
                required: 'A message is required.',
                minLength: { value: 20, message: 'Please write a bit more — at least 20 characters.' },
              })}
            />
            {errors.note && <p className="text-[12px] text-destructive mt-1">{errors.note.message}</p>}
            <p className="text-[12px] text-muted-foreground mt-2">{'{candidate_name}'} will be replaced with each recipient's name.</p>
          </CardContent>
        </Card>

        {/* Live preview of what the first recipient will receive */}
        <Card className="overflow-hidden">
          <CardContent className="p-0">
            <div className="flex items-center justify-between px-5 py-3 border-b border-border/60 bg-surface-subtle/60">
              <h2 className="text-[13.5px] font-semibold text-foreground">Preview</h2>
              <span className="text-[12px] text-muted-foreground">As {selectedCandidate.name} will see it</span>
            </div>
            <div className="p-5 space-y-3">
              <div className="text-[12px] text-muted-foreground">
                <span className="font-medium text-foreground">Subject:</span> Interview invitation · {application.company.name}
              </div>
              <div className="rounded-2xl bg-surface-subtle/60 p-4 text-[13.5px] leading-relaxed whitespace-pre-wrap text-foreground/90">
                {(noteValue || '').replace(/\{candidate_name\}/g, selectedCandidate.name.split(' ')[0] ?? 'there')}
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-border/70 px-4 py-3">
                <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                  <Clock size={14} /> Complete by <span className="font-medium text-foreground">{deadlineValue ? new Date(deadlineValue + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—'}</span>
                </div>
                <span className="rounded-full bg-primary text-primary-foreground px-4 py-1.5 text-[12.5px] font-medium">Start interview</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <p className="text-sm text-muted-foreground">
          Interview invitations cannot be sent until the invitation endpoint is implemented.
        </p>
        <Button type="submit" data-testid="btn-send-invitations" disabled title="Invitation delivery is not yet available." size="lg"
          className={cn('w-full gap-2')}>
          <Send size={16} />
          Send Invitation
        </Button>
      </form>
    </div>
  );
}
