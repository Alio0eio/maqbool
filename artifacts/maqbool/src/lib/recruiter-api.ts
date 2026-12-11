import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  RecruiterJobCreate,
  RecruiterJobListQuery,
  RecruiterJobResponse,
  RecruiterJobUpdate,
  RecruiterListMeta,
  RecruiterScreeningQuestionResponse,
  RecruiterScreeningQuestionType,
} from '@workspace/api-zod/recruiter';
import { authenticatedApiRequest } from './authenticated-api';

export interface RecruiterMembership {
  companyId: number;
  companyName: string;
  role: 'owner' | 'admin' | 'recruiter' | 'hiring_manager' | 'billing_admin';
  status: 'active' | 'invited' | 'inactive';
}

export interface RecruiterContext {
  user: { id: number; name: string; email: string; role: 'recruiter' };
  activeCompany: {
    id: number;
    name: string;
    role: RecruiterMembership['role'];
    capabilities: string[];
  } | null;
  memberships: RecruiterMembership[];
}

export interface RecruiterCompany {
  id: number;
  name: string;
  industry: string | null;
  website: string | null;
  logoUrl: string | null;
  size: string | null;
  location: string | null;
  description: string | null;
  culture: string | null;
  benefits: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RecruiterTeamMember {
  id: number;
  userId: number;
  name: string;
  email: string;
  role: RecruiterMembership['role'];
  status: 'active' | 'invited' | 'inactive';
  joinedAt: string | null;
}

export type RecruiterJob = RecruiterJobResponse;
export type RecruiterScreeningQuestion = RecruiterScreeningQuestionResponse;
export type RecruiterJobList = { jobs: RecruiterJob[]; pagination: RecruiterListMeta };
export type RecruiterScreeningQuestionInput = {
  id?: number;
  question: string;
  type: RecruiterScreeningQuestionType;
  options?: string[];
  required: boolean;
  order: number;
};

export async function getRecruiterJobs(
  query: Partial<RecruiterJobListQuery> = {},
  signal?: AbortSignal,
) {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) searchParams.set(key, String(value));
  }
  const queryString = searchParams.toString();
  const response = await authenticatedApiRequest<{
    jobs: unknown[];
    pagination: unknown;
  }>(`/recruiter/jobs${queryString ? `?${queryString}` : ''}`, { signal });

  if (!Array.isArray(response.jobs)) {
    throw new Error('Invalid recruiter jobs response');
  }

  const { recruiterJobResponseSchema, recruiterListMetaSchema } = await import('@workspace/api-zod/recruiter');
  return {
    jobs: response.jobs.map((job) => recruiterJobResponseSchema.parse(job)),
    pagination: recruiterListMetaSchema.parse(response.pagination),
  };
}

export function useRecruiterJobSearch(search: string, enabled: boolean) {
  const context = useRecruiterContext();
  const normalizedSearch = search.trim();
  const [debouncedSearch, setDebouncedSearch] = useState(normalizedSearch);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(normalizedSearch), 250);
    return () => window.clearTimeout(timer);
  }, [normalizedSearch]);

  const isDebouncing = normalizedSearch !== debouncedSearch;
  const pageQuery = { page: 1, limit: 6, search: debouncedSearch };
  const jobsQuery = useQuery({
    queryKey: [
      'recruiter-jobs',
      context.data?.user.id,
      context.data?.activeCompany?.id,
      pageQuery,
    ],
    queryFn: ({ signal }) => getRecruiterJobs(pageQuery, signal),
    enabled:
      enabled &&
      !isDebouncing &&
      Boolean(debouncedSearch) &&
      context.data?.activeCompany !== null &&
      context.data?.activeCompany !== undefined,
    retry: 1,
    staleTime: 30_000,
  });

  return { ...jobsQuery, isDebouncing };
}

export async function getRecruiterJob(jobId: number, signal?: AbortSignal) {
  const response = await authenticatedApiRequest<unknown>(`/recruiter/jobs/${jobId}`, { signal });
  const { recruiterJobResponseSchema } = await import('@workspace/api-zod/recruiter');
  return recruiterJobResponseSchema.parse(response);
}

export async function createRecruiterJob(job: RecruiterJobCreate) {
  const response = await authenticatedApiRequest<unknown>('/recruiter/jobs', {
    method: 'POST',
    body: JSON.stringify(job),
    headers: { 'Content-Type': 'application/json' },
  });
  const { recruiterJobResponseSchema } = await import('@workspace/api-zod/recruiter');
  return recruiterJobResponseSchema.parse(response);
}

export async function updateRecruiterJob(
  jobId: number,
  job: Omit<RecruiterJobUpdate, 'expectedVersion'>,
  expectedVersion: number,
) {
  const response = await authenticatedApiRequest<unknown>(`/recruiter/jobs/${jobId}`, {
    method: 'PUT',
    body: JSON.stringify({ ...job, expectedVersion }),
    headers: { 'Content-Type': 'application/json' },
  });
  const { recruiterJobResponseSchema } = await import('@workspace/api-zod/recruiter');
  return recruiterJobResponseSchema.parse(response);
}

export async function getRecruiterScreeningQuestions(jobId: number, signal?: AbortSignal) {
  const response = await authenticatedApiRequest<unknown>(`/jobs/${jobId}/screening-questions`, { signal });
  if (!Array.isArray(response)) {
    throw new Error('Invalid recruiter screening questions response');
  }
  const { recruiterScreeningQuestionResponseSchema } = await import('@workspace/api-zod/recruiter');
  return response.map((question) => recruiterScreeningQuestionResponseSchema.parse(question));
}

export async function replaceRecruiterScreeningQuestions(
  jobId: number,
  questions: RecruiterScreeningQuestionInput[],
  expectedVersion: number,
) {
  const response = await authenticatedApiRequest<unknown>(`/jobs/${jobId}/screening-questions`, {
    method: 'PUT',
    body: JSON.stringify({ questions, expectedVersion }),
    headers: { 'Content-Type': 'application/json' },
  });
  if (!Array.isArray(response)) {
    throw new Error('Invalid recruiter screening questions response');
  }
  const { recruiterScreeningQuestionResponseSchema } = await import('@workspace/api-zod/recruiter');
  return response.map((question) => recruiterScreeningQuestionResponseSchema.parse(question));
}

export async function publishRecruiterJob(jobId: number, expectedVersion: number) {
  const response = await authenticatedApiRequest<unknown>(`/recruiter/jobs/${jobId}/publish`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion }),
    headers: { 'Content-Type': 'application/json' },
  });
  const { recruiterJobResponseSchema } = await import('@workspace/api-zod/recruiter');
  return recruiterJobResponseSchema.parse(response);
}

export async function getRecruiterContext(signal?: AbortSignal) {
  return authenticatedApiRequest<RecruiterContext>('/recruiter/context', { signal });
}

export async function selectRecruiterCompany(companyId: number) {
  return authenticatedApiRequest<{ activeCompany: RecruiterContext['activeCompany'] }>(
    '/recruiter/context/active',
    { method: 'POST', body: JSON.stringify({ companyId }), headers: { 'Content-Type': 'application/json' } },
  );
}

export async function getRecruiterCompany(signal?: AbortSignal) {
  const response = await authenticatedApiRequest<{ company: RecruiterCompany }>('/recruiter/company', { signal });
  return response.company;
}

export async function updateRecruiterCompany(patch: Partial<RecruiterCompany>) {
  const response = await authenticatedApiRequest<{ company: RecruiterCompany }>(
    '/recruiter/company',
    { method: 'PATCH', body: JSON.stringify(patch), headers: { 'Content-Type': 'application/json' } },
  );
  return response.company;
}

export async function getRecruiterTeam(signal?: AbortSignal) {
  const response = await authenticatedApiRequest<{ members: RecruiterTeamMember[] }>('/recruiter/team', { signal });
  return response.members;
}

export async function inviteRecruiterTeamMember(email: string, role: 'admin' | 'recruiter' | 'hiring_manager' | 'billing_admin') {
  return authenticatedApiRequest<{ invitation: { id: number; email: string; role: string; expiresAt: string; token: string } }>(
    '/recruiter/invitations',
    { method: 'POST', body: JSON.stringify({ email, role }), headers: { 'Content-Type': 'application/json' } },
  );
}

export async function updateRecruiterTeamMember(memberId: number, role: RecruiterMembership['role']) {
  return authenticatedApiRequest<{ member: RecruiterTeamMember }>(
    `/recruiter/team/${memberId}`,
    { method: 'PATCH', body: JSON.stringify({ role }), headers: { 'Content-Type': 'application/json' } },
  );
}

export async function removeRecruiterTeamMember(memberId: number) {
  return authenticatedApiRequest<{ member: RecruiterTeamMember }>(`/recruiter/team/${memberId}`, { method: 'DELETE' });
}

export function useRecruiterContext() {
  return useQuery({
    queryKey: ['recruiter-context'],
    queryFn: ({ signal }) => getRecruiterContext(signal),
  });
}

export function useRecruiterCompany() {
  return useQuery({
    queryKey: ['recruiter-company'],
    queryFn: ({ signal }) => getRecruiterCompany(signal),
  });
}

export function useRecruiterTeam() {
  return useQuery({
    queryKey: ['recruiter-team'],
    queryFn: ({ signal }) => getRecruiterTeam(signal),
  });
}

export function useRecruiterCompanyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateRecruiterCompany,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recruiter-company'] });
      queryClient.invalidateQueries({ queryKey: ['recruiter-context'] });
    },
  });
}
