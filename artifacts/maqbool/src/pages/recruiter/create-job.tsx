import { useEffect, useRef, useState } from 'react';
import { useLocation, useParams, useSearch } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { Check, ChevronRight, ArrowLeft, Plus, X } from 'lucide-react';
import { ApiError } from '@workspace/api-client-react';
import type { RecruiterJobCreate, RecruiterScreeningQuestionType } from '@workspace/api-zod/recruiter';
import {
  createRecruiterJob,
  getRecruiterJob,
  getRecruiterScreeningQuestions,
  publishRecruiterJob,
  replaceRecruiterScreeningQuestions,
  updateRecruiterJob,
  useRecruiterContext,
  type RecruiterJob,
} from '@/lib/recruiter-api';
import { PageHeader } from '@/components/shared/page-header';
import { ViewfinderCard } from '@/components/shared/viewfinder-card';
import { CardContent } from '@workspace/design-system/card';
import { Button } from '@workspace/design-system/button';
import { Input } from '@workspace/design-system/input';
import { Textarea } from '@workspace/design-system/textarea';
import { Label } from '@workspace/design-system/label';
import { Badge } from '@workspace/design-system/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@workspace/design-system/select';
import { cn } from '@workspace/design-system/utils';
import { Stepper } from '@/components/shared/stepper';
import { toast } from '@workspace/design-system/hooks/use-toast';
import { AnimatePresence, motion } from 'framer-motion';
import { StepTransition, useStepDirection } from '@/components/shared/step-transition';

const STEPS = [
  { key: 'basic', label: 'Basic Info', desc: 'Title, location, type' },
  { key: 'description', label: 'Description', desc: 'Role details & requirements' },
  { key: 'screening', label: 'Screening', desc: 'Filter questions' },
  { key: 'publish', label: 'Publish', desc: 'Review & go live' },
] as const;

type Step = (typeof STEPS)[number]['key'];

interface JobFormValues {
  title: string;
  department: string;
  experienceLevel: string;
  location: string;
  locationType: 'remote' | 'hybrid' | 'onsite';
  type: 'full_time' | 'part_time' | 'contract' | 'internship';
  salaryMin: string;
  salaryMax: string;
  closingDate: string;
  description: string;
  requirements: string;
  responsibilities: string;
  benefits: string;
}

type WizardQuestion = {
  clientKey: string;
  templateId?: number;
  serverId?: number;
  question: string;
  type: RecruiterScreeningQuestionType;
  options: string[];
  required: boolean;
};

const SCREENING_QUESTION_TEMPLATES: Array<Omit<WizardQuestion, 'clientKey' | 'serverId'>> = [
  { templateId: 1, question: 'Do you have experience with B2B enterprise SaaS platforms?', type: 'yes_no', options: [], required: true },
  { templateId: 2, question: 'Please share a link to your portfolio.', type: 'text', options: [], required: true },
  { templateId: 3, question: 'How many years of experience do you have with Figma?', type: 'text', options: [], required: false },
  { templateId: 4, question: 'Are you comfortable working in a hybrid environment (3 days/week in office)?', type: 'yes_no', options: [], required: true },
  { templateId: 5, question: 'What is your expected salary range?', type: 'text', options: [], required: false },
];

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return 'Please try again.';
}

function toJobFormValues(job: RecruiterJob): JobFormValues {
  return {
    title: job.title,
    department: job.department ?? '',
    experienceLevel: job.experienceLevel ?? '',
    location: job.location,
    locationType: job.locationType,
    type: job.type,
    salaryMin: job.salaryMin == null ? '' : String(job.salaryMin),
    salaryMax: job.salaryMax == null ? '' : String(job.salaryMax),
    closingDate: job.closingDate ?? '',
    description: job.description ?? '',
    requirements: job.requirements ?? '',
    responsibilities: job.responsibilities ?? '',
    benefits: job.benefits ?? '',
  };
}

function toJobPayload(form: JobFormValues, skills: string[]): RecruiterJobCreate {
  const salaryValue = (value: string) => {
    if (!value.trim()) return null;
    const salary = Number(value);
    if (!Number.isSafeInteger(salary) || salary < 0) {
      throw new Error('Salary values must be non-negative whole numbers.');
    }
    return salary;
  };
  const salaryMin = salaryValue(form.salaryMin);
  const salaryMax = salaryValue(form.salaryMax);
  if (salaryMin !== null && salaryMax !== null && salaryMin > salaryMax) {
    throw new Error('Maximum salary must be at least the minimum salary.');
  }

  return {
    title: form.title.trim(),
    department: form.department.trim() || null,
    experienceLevel: form.experienceLevel.trim() || null,
    location: form.location.trim(),
    locationType: form.locationType,
    type: form.type,
    salaryMin,
    salaryMax,
    salaryCurrency: salaryMin !== null || salaryMax !== null ? 'USD' : null,
    closingDate: form.closingDate || null,
    description: form.description || null,
    requirements: form.requirements || null,
    responsibilities: form.responsibilities || null,
    benefits: form.benefits || null,
    skills,
  };
}

function toWizardQuestions(questions: Awaited<ReturnType<typeof getRecruiterScreeningQuestions>>): WizardQuestion[] {
  return questions.map((question) => ({
    clientKey: `server-${question.id}`,
    serverId: question.id,
    question: question.question,
    type: question.type,
    options: question.options,
    required: question.required,
  }));
}

// Which fields must pass validation before the wizard allows advancing past
// a given step. Screening/publish have no plain-text fields of their own.
const STEP_FIELDS: Record<Step, (keyof JobFormValues)[]> = {
  basic: ['title', 'location'],
  description: ['description'],
  screening: [],
  publish: [],
};

export default function CreateJobFlow() {
  const params = useParams<{ step: string }>();
  const step = (STEPS.some(({ key }) => key === params.step) ? params.step : 'basic') as Step;
  const [, setLocation] = useLocation();
  const search = useSearch();
  const queryClient = useQueryClient();
  const recruiterContext = useRecruiterContext();
  const companyId = recruiterContext.data?.activeCompany?.id;
  const requestedJobId = new URLSearchParams(search).get('jobId');
  const parsedJobId = requestedJobId === null ? undefined : Number(requestedJobId);
  const jobId =
    parsedJobId !== undefined && Number.isSafeInteger(parsedJobId) && parsedJobId > 0
      ? parsedJobId
      : undefined;
  const invalidJobId = requestedJobId !== null && jobId === undefined;
  const draftQuery = useQuery({
    queryKey: ['recruiter-job-draft', recruiterContext.data?.user.id, companyId, jobId],
    queryFn: async ({ signal }) => {
      if (jobId === undefined) throw new Error('A job ID is required to load this draft.');
      const [job, screeningQuestions] = await Promise.all([
        getRecruiterJob(jobId, signal),
        getRecruiterScreeningQuestions(jobId, signal),
      ]);
      return { job, screeningQuestions };
    },
    enabled: jobId !== undefined && companyId !== undefined,
  });
  const isExistingNonDraft =
    draftQuery.data !== undefined && draftQuery.data.job.status !== 'draft';

  const stepIdx = STEPS.findIndex(s => s.key === step);
  const direction = useStepDirection(stepIdx);
  const jobVersion = useRef<number | null>(null);
  const saveInProgress = useRef(false);
  const publishInProgress = useRef(false);
  const [hydratedJobId, setHydratedJobId] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);

  const {
    register,
    control,
    trigger,
    watch,
    reset,
    formState: { errors },
  } = useForm<JobFormValues>({
    mode: 'onBlur',
    defaultValues: {
      title: '', department: '', experienceLevel: 'Senior', location: '', locationType: 'hybrid',
      type: 'full_time', salaryMin: '', salaryMax: '', closingDate: '',
      description: '', requirements: '', responsibilities: '', benefits: '',
    },
  });
  const form = watch();

  const [skills, setSkills] = useState<string[]>([]);
  const [questions, setQuestions] = useState<WizardQuestion[]>([]);
  const remainingQuestions = SCREENING_QUESTION_TEMPLATES.filter(
    (template) => !questions.some(
      (question) =>
        question.templateId === template.templateId ||
        (question.question === template.question && question.type === template.type),
    ),
  );

  useEffect(() => {
    if (!draftQuery.data || jobId === undefined || hydratedJobId === jobId) return;
    reset(toJobFormValues(draftQuery.data.job));
    setSkills(draftQuery.data.job.skills);
    setQuestions(toWizardQuestions(draftQuery.data.screeningQuestions));
    jobVersion.current = draftQuery.data.job.version;
    setHydratedJobId(jobId);
  }, [draftQuery.data, hydratedJobId, jobId, reset]);

  function getStepUrl(nextStep: Step, currentJobId?: number) {
    return `/recruiter/jobs/new/${nextStep}${currentJobId === undefined ? '' : `?jobId=${currentJobId}`}`;
  }

  async function saveDraft(): Promise<RecruiterJob> {
    if (saveInProgress.current) throw new Error('A draft save is already in progress.');
    saveInProgress.current = true;
    setIsSaving(true);
    try {
      const payload = toJobPayload(form, skills);
      let savedJob: RecruiterJob;
      if (jobId === undefined) {
        savedJob = await createRecruiterJob(payload);
        jobVersion.current = savedJob.version;
        reset(toJobFormValues(savedJob));
        setSkills(savedJob.skills);
        setHydratedJobId(savedJob.id);
        setLocation(getStepUrl(step, savedJob.id));
      } else {
        let expectedVersion = jobVersion.current;
        if (expectedVersion === null) {
          expectedVersion = (await getRecruiterJob(jobId)).version;
        }
        savedJob = await updateRecruiterJob(jobId, payload, expectedVersion);
        jobVersion.current = savedJob.version;
      }

      const persistedQuestions = await replaceRecruiterScreeningQuestions(
        savedJob.id,
        questions.map((question, order) => ({
          ...(question.serverId === undefined ? {} : { id: question.serverId }),
          question: question.question,
          type: question.type,
          options: question.options,
          required: question.required,
          order,
        })),
        savedJob.version,
      );
      setQuestions(toWizardQuestions(persistedQuestions));

      try {
        savedJob = await getRecruiterJob(savedJob.id);
        jobVersion.current = savedJob.version;
        reset(toJobFormValues(savedJob));
        setSkills(savedJob.skills);
      } catch (error) {
        jobVersion.current = null;
        throw error;
      }

      await queryClient.invalidateQueries({ queryKey: ['recruiter-jobs'] });
      await queryClient.invalidateQueries({ queryKey: ['recruiter-dashboard'] });
      return savedJob;
    } finally {
      saveInProgress.current = false;
      setIsSaving(false);
    }
  }

  async function next() {
    const fields = STEP_FIELDS[step];
    if (fields.length > 0) {
      const valid = await trigger(fields);
      if (!valid) return;
    }
    const nextStep = STEPS[stepIdx + 1];
    if (!nextStep) return;
    try {
      const savedJob = await saveDraft();
      setLocation(getStepUrl(nextStep.key, savedJob.id));
    } catch (error) {
      toast({ title: "Couldn't save draft", description: getErrorMessage(error), variant: 'destructive' });
    }
  }

  async function prev() {
    const prevStep = STEPS[stepIdx - 1];
    if (!prevStep) {
      if (jobId === undefined) {
        setLocation('/recruiter/jobs');
        return;
      }
      try {
        await saveDraft();
        setLocation('/recruiter/jobs');
      } catch (error) {
        toast({ title: "Couldn't save draft", description: getErrorMessage(error), variant: 'destructive' });
      }
      return;
    }

    try {
      const savedJob = await saveDraft();
      setLocation(getStepUrl(prevStep.key, savedJob.id));
    } catch (error) {
      toast({ title: "Couldn't save draft", description: getErrorMessage(error), variant: 'destructive' });
    }
  }

  async function publish() {
    if (publishInProgress.current) return;
    publishInProgress.current = true;
    setIsPublishing(true);
    try {
      const basicFields: (keyof JobFormValues)[] = [
        'title',
        'location',
        'salaryMin',
        'salaryMax',
        'closingDate',
      ];
      if (!(await trigger(basicFields))) {
        setLocation(getStepUrl('basic', jobId));
        return;
      }
      if (!(await trigger(['description']))) {
        setLocation(getStepUrl('description', jobId));
        return;
      }

      const savedJob = await saveDraft();
      const completedJob = savedJob.status === 'draft'
        ? await publishRecruiterJob(savedJob.id, savedJob.version)
        : savedJob;
      await queryClient.invalidateQueries({ queryKey: ['recruiter-jobs'] });
      await queryClient.invalidateQueries({ queryKey: ['recruiter-dashboard'] });
      toast({
        title: savedJob.status === 'draft' ? 'Job published' : 'Changes saved',
        description: savedJob.status === 'draft'
          ? `${completedJob.title} is now live for candidates.`
          : `${completedJob.title} has been updated.`,
      });
      setLocation('/recruiter/jobs');
    } catch (error) {
      toast({ title: "Couldn't publish job", description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      publishInProgress.current = false;
      setIsPublishing(false);
    }
  }

  if (invalidJobId) {
    return <p role="alert" className="text-sm text-destructive">This job draft URL has an invalid ID.</p>;
  }
  if (
    jobId !== undefined &&
    (draftQuery.isPending || (draftQuery.isSuccess && hydratedJobId !== jobId))
  ) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading job draft…</p>;
  }
  if (jobId !== undefined && draftQuery.isError) {
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">
          Couldn’t load this job draft. {getErrorMessage(draftQuery.error)}
        </p>
        <Button variant="outline" onClick={() => void draftQuery.refetch()}>Retry</Button>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto pb-12 space-y-8">
      <PageHeader
        sticky
        title={jobId === undefined ? 'Create New Job' : 'Edit Job'}
        eyebrow={`Step ${stepIdx + 1} of ${STEPS.length} · ${STEPS[stepIdx].label}`}
        description={STEPS[stepIdx].desc}
        actions={
          <Button
            variant="ghost"
            size="icon"
            onClick={prev}
            disabled={isSaving || isPublishing}
            aria-label={stepIdx === 0 ? 'Cancel' : 'Back'}
          >
            <ArrowLeft className="w-[18px] h-[18px]" />
          </Button>
        }
      />

      <Stepper steps={STEPS} current={stepIdx} />

      {/* Step content */}
      <fieldset disabled={isSaving || isPublishing} className="contents">
      <ViewfinderCard className="overflow-hidden">
        <CardContent className="p-6">
        <StepTransition stepKey={step} direction={direction}>
        {step === 'basic' && (
          <div className="space-y-6">
            <h2 className="text-[15px] font-semibold text-foreground tracking-[-0.01em]">Basic information</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="sm:col-span-2 space-y-1.5">
                <Label htmlFor="title">Job title *</Label>
                <Input
                  id="title"
                  data-testid="input-title"
                  {...register('title', { required: 'Job title is required.' })}
                  placeholder="e.g. Senior Product Designer"
                  className={cn(errors.title && 'border-destructive focus-visible:border-destructive')}
                />
                {errors.title && <p className="text-xs text-destructive">{errors.title.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label>Department</Label>
                <Controller
                  name="department"
                  control={control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger data-testid="select-department">
                        <SelectValue placeholder="Select department" />
                      </SelectTrigger>
                      <SelectContent>
                        {['Design', 'Engineering', 'Product', 'Data & Analytics', 'Marketing', 'Sales', 'Operations'].map(d => (
                          <SelectItem key={d} value={d}>{d}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Experience level</Label>
                <Controller
                  name="experienceLevel"
                  control={control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger data-testid="select-level">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {['Entry', 'Mid', 'Senior', 'Lead', 'Director'].map(l => (
                          <SelectItem key={l} value={l}>{l}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="location">Location *</Label>
                <Input
                  id="location"
                  data-testid="input-location"
                  {...register('location', { required: 'Location is required.' })}
                  placeholder="e.g. San Francisco, CA"
                  className={cn(errors.location && 'border-destructive focus-visible:border-destructive')}
                />
                {errors.location && <p className="text-xs text-destructive">{errors.location.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label>Work type</Label>
                <Controller
                  name="locationType"
                  control={control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger data-testid="select-location-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="remote">Remote</SelectItem>
                        <SelectItem value="hybrid">Hybrid</SelectItem>
                        <SelectItem value="onsite">On-site</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Employment type</Label>
                <Controller
                  name="type"
                  control={control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger data-testid="select-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="full_time">Full-time</SelectItem>
                        <SelectItem value="part_time">Part-time</SelectItem>
                        <SelectItem value="contract">Contract</SelectItem>
                        <SelectItem value="internship">Internship</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="closingDate">Closing date</Label>
                <Input
                  id="closingDate"
                  data-testid="input-closing"
                  type="date"
                  {...register('closingDate', {
                    validate: (v) => !v || v >= new Date().toISOString().slice(0, 10) || 'Closing date must be in the future.',
                  })}
                  className={cn(errors.closingDate && 'border-destructive focus-visible:border-destructive')}
                />
                {errors.closingDate && <p className="text-xs text-destructive">{errors.closingDate.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="salaryMin">Salary min ($)</Label>
                <Input
                  id="salaryMin"
                  data-testid="input-salary-min"
                  type="number"
                  {...register('salaryMin', {
                    validate: (value) => !value || (Number.isSafeInteger(Number(value)) && Number(value) >= 0) || 'Enter a non-negative whole amount.',
                  })}
                  placeholder="130000"
                  className={cn(errors.salaryMin && 'border-destructive focus-visible:border-destructive')}
                />
                {errors.salaryMin && <p className="text-xs text-destructive">{errors.salaryMin.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="salaryMax">Salary max ($)</Label>
                <Input
                  id="salaryMax"
                  data-testid="input-salary-max"
                  type="number"
                  {...register('salaryMax', {
                    validate: (value) =>
                      !value ||
                      (Number.isSafeInteger(Number(value)) && Number(value) >= 0 &&
                        (!form.salaryMin || Number(value) >= Number(form.salaryMin))) ||
                      'Enter a whole amount at least as large as the minimum.',
                  })}
                  placeholder="170000"
                  className={cn(errors.salaryMax && 'border-destructive focus-visible:border-destructive')}
                />
                {errors.salaryMax && <p className="text-xs text-destructive">{errors.salaryMax.message}</p>}
              </div>
            </div>
          </div>
        )}

        {step === 'description' && (
          <div className="space-y-6">
            <h2 className="text-[15px] font-semibold text-foreground tracking-[-0.01em]">Job description</h2>
            <div className="space-y-1.5">
              <Label htmlFor="description">Job description *</Label>
              <Textarea
                id="description"
                data-testid="input-description"
                {...register('description', {
                  required: 'A job description is required.',
                  minLength: { value: 40, message: 'Please write at least 40 characters.' },
                })}
                placeholder="Describe the role, team, and impact..."
                rows={5}
                className={cn('resize-none', errors.description && 'border-destructive focus-visible:border-destructive')}
              />
              {errors.description && <p className="text-xs text-destructive">{errors.description.message}</p>}
            </div>
            {[
              { key: 'responsibilities' as const, label: 'Responsibilities', placeholder: '• Lead end-to-end design for key product areas\n• Collaborate with engineers and PMs...' },
              { key: 'requirements' as const, label: 'Requirements', placeholder: '• 5+ years of product design experience\n• Expert-level Figma skills...' },
              { key: 'benefits' as const, label: 'Benefits & Perks', placeholder: '• Competitive equity package\n• Comprehensive health benefits...' },
            ].map(({ key, label, placeholder }) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={key}>{label}</Label>
                <Textarea id={key} data-testid={`input-${key}`} {...register(key)} placeholder={placeholder} rows={5} className="resize-none" />
              </div>
            ))}
            <div className="space-y-1.5">
              <Label>Skills (tags)</Label>
              <div className="flex flex-wrap items-center gap-2 p-3 rounded-[10px] border border-border/60 bg-white">
                {skills.map(s => (
                  <Badge key={s} variant="secondary" className="gap-1 pr-1.5">
                    {s}
                    <button
                      type="button"
                      onClick={() => setSkills(prev => prev.filter(sk => sk !== s))}
                      className="text-primary/60 hover:text-primary"
                      aria-label={`Remove ${s}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </Badge>
                ))}
                <input
                  placeholder="Add skill…"
                  className="outline-none text-sm flex-1 min-w-24 bg-transparent placeholder:text-muted-foreground/70"
                  onKeyDown={e => { if (e.key === 'Enter') { const v = (e.target as HTMLInputElement).value.trim(); if (v) { setSkills(prev => [...prev, v]); (e.target as HTMLInputElement).value = ''; } }}}
                />
              </div>
            </div>
          </div>
        )}

        {step === 'screening' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-[15px] font-semibold text-foreground tracking-[-0.01em]">Screening questions</h2>
              <p className="text-[13px] text-muted-foreground mt-1">Add questions to filter candidates before they advance to interviews.</p>
            </div>
            <div className="space-y-3">
              {questions.map((q, i) => (
                <div key={q.clientKey} className="p-4 rounded-[10px] border border-border/60 bg-surface-subtle/60">
                  <div className="flex items-start gap-3">
                    <span className="w-6 h-6 bg-primary text-primary-foreground rounded-full flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[13.5px] font-medium text-foreground">{q.question}</p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        <Badge variant="info" className="capitalize">{q.type.replace('_', ' ')}</Badge>
                        {q.required && <Badge variant="destructive">Required</Badge>}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQuestions(qs => qs.filter(x => x.clientKey !== q.clientKey))}
                      className="text-muted-foreground hover:text-destructive p-1 rounded transition-colors shrink-0"
                      aria-label="Remove question"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
              {questions.length === 0 && (
                <p className="text-[13px] text-muted-foreground text-center py-6">No screening questions yet — candidates will go straight through without prescreening.</p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              className="w-full border-dashed"
              disabled={remainingQuestions.length === 0}
              onClick={() => {
                const template = remainingQuestions[0];
                if (template) {
                  setQuestions((current) => [
                    ...current,
                    {
                      ...template,
                      clientKey: `template-${template.templateId}`,
                    },
                  ]);
                }
              }}
            >
              <Plus className="w-4 h-4" />
              {remainingQuestions.length === 0 ? 'All available questions added' : 'Add question'}
            </Button>
          </div>
        )}

        {step === 'publish' && (
          <div className="space-y-6">
            <h2 className="text-[15px] font-semibold text-foreground tracking-[-0.01em]">
              {isExistingNonDraft ? 'Review changes' : 'Review & publish'}
            </h2>
            <div className="p-4 bg-success/10 border border-success/30 rounded-2xl flex items-start gap-3">
              <span className="w-8 h-8 rounded-full bg-success text-success-foreground flex items-center justify-center shrink-0">
                <Check className="w-4 h-4" strokeWidth={3} />
              </span>
              <div>
                <p className="text-[13.5px] font-semibold text-success">
                  {isExistingNonDraft ? 'Ready to save' : 'Ready to publish'}
                </p>
                <p className="text-[12.5px] text-success/80 mt-0.5">
                  {isExistingNonDraft
                    ? 'Your job changes will be saved without changing its current status.'
                    : 'Your job posting is complete. Publishing will make it live and visible to candidates.'}
                </p>
              </div>
            </div>

            {/* How candidates will see it */}
            <div>
              <p className="text-[12px] font-medium text-muted-foreground mb-2">How candidates will see it</p>
              <div className="rounded-2xl border border-border/70 bg-white p-5 shadow-[0_8px_24px_-12px_hsl(var(--primary)/0.25)]">
                <div className="flex items-center gap-3.5">
                  <span className="w-12 h-12 rounded-xl bg-gradient-to-br from-primary to-secondary text-primary-foreground flex items-center justify-center font-semibold shrink-0">
                    SF
                  </span>
                  <div className="min-w-0">
                    <p className="text-[16px] font-semibold tracking-[-0.01em] truncate">{form.title || 'Untitled role'}</p>
                    <p className="text-[13px] text-muted-foreground truncate">
                      Stratos Financial{form.location ? ` · ${form.location}` : ''}
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px]">
                  <span className="rounded-full bg-muted px-2.5 py-1 font-medium capitalize">{form.type.replace('_', ' ')}</span>
                  {form.locationType && <span className="rounded-full bg-muted px-2.5 py-1 font-medium capitalize">{String(form.locationType).replace('_', ' ')}</span>}
                  {(form.salaryMin || form.salaryMax) && (
                    <span className="rounded-full bg-success/[0.08] text-success px-2.5 py-1 font-semibold">
                      ${form.salaryMin || '0'} – ${form.salaryMax || '0'}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="space-y-3">
              {[
                { label: 'Title', value: form.title || '—' },
                { label: 'Department', value: form.department || '—' },
                { label: 'Location', value: form.location ? `${form.location} · ${form.locationType}` : '—' },
                { label: 'Type', value: form.type.replace('_', '-') },
                { label: 'Salary', value: form.salaryMin || form.salaryMax ? `$${form.salaryMin || '0'} – $${form.salaryMax || '0'}` : 'Not specified' },
                { label: 'Screening Questions', value: `${questions.length} question${questions.length === 1 ? '' : 's'} configured` },
              ].map(({ label, value }) => (
                <div key={label} className="flex justify-between text-[13.5px] border-b border-border/60 pb-2.5">
                  <span className="text-muted-foreground font-medium">{label}</span>
                  <span className="text-foreground font-medium">{value}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        </StepTransition>
        </CardContent>
      </ViewfinderCard>
      </fieldset>

      {/* Navigation */}
      <div className="flex justify-between">
        <Button variant="outline" data-testid="btn-back" onClick={() => void prev()} disabled={isSaving || isPublishing}>
          <ArrowLeft className="w-[15px] h-[15px]" /> {stepIdx === 0 ? 'Cancel' : 'Back'}
        </Button>
        {step === 'publish' ? (
          <Button data-testid="btn-publish" onClick={() => void publish()} disabled={isSaving || isPublishing}>
            <Check className="w-[15px] h-[15px]" />
            {isPublishing ? 'Saving…' : isExistingNonDraft ? 'Save changes' : 'Publish job'}
          </Button>
        ) : (
          <Button data-testid="btn-next" onClick={() => void next()} disabled={isSaving || isPublishing}>
            {isSaving ? 'Saving…' : 'Continue'} <ChevronRight className="w-[15px] h-[15px]" />
          </Button>
        )}
      </div>
    </div>
  );
}
