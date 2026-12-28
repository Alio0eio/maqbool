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
import {
  recruiterApplicationComparisonResponseSchema,
  recruiterApplicationDetailResponseSchema,
  recruiterApplicationListResponseSchema,
  recruiterBulkApplicationStatusResponseSchema,
  recruiterCandidateListResponseSchema,
  recruiterCandidateProfileResponseSchema,
  recruiterDashboardStatsResponseSchema,
  recruiterPipelineResponseSchema,
  type RecruiterApplicationListQuery,
  type RecruiterCandidateListQuery,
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
export type RecruiterCandidate = ReturnType<typeof recruiterCandidateListResponseSchema.parse>['candidates'][number];
export type RecruiterCandidateProfile = ReturnType<typeof recruiterCandidateProfileResponseSchema.parse>;
export type RecruiterApplication = ReturnType<typeof recruiterApplicationListResponseSchema.parse>['applications'][number];
export type RecruiterApplicationDetail = ReturnType<typeof recruiterApplicationDetailResponseSchema.parse>;
export type RecruiterPipeline = ReturnType<typeof recruiterPipelineResponseSchema.parse>;
export type RecruiterDashboardStats = ReturnType<typeof recruiterDashboardStatsResponseSchema.parse>;
export type RecruiterScreeningQuestionInput = {
  id?: number;
  question: string;
  type: RecruiterScreeningQuestionType;
  options?: string[];
  required: boolean;
  order: number;
};

function queryString(query: object) {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) searchParams.set(key, String(value));
  }
  const value = searchParams.toString();
  return value ? `?${value}` : '';
}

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

export async function getRecruiterDashboard(signal?: AbortSignal) {
  const response = await authenticatedApiRequest<unknown>('/recruiter/dashboard', { signal });
  return recruiterDashboardStatsResponseSchema.parse(response);
}

export async function getRecruiterCandidates(
  query: Partial<RecruiterCandidateListQuery> = {},
  signal?: AbortSignal,
) {
  const response = await authenticatedApiRequest<unknown>(
    `/recruiter/candidates${queryString(query)}`,
    { signal },
  );
  return recruiterCandidateListResponseSchema.parse(response);
}

export async function getRecruiterCandidate(candidateId: number, signal?: AbortSignal) {
  const response = await authenticatedApiRequest<unknown>(`/recruiter/candidates/${candidateId}`, { signal });
  return recruiterCandidateProfileResponseSchema.parse(response);
}

export async function getRecruiterApplications(
  query: Partial<RecruiterApplicationListQuery> = {},
  signal?: AbortSignal,
) {
  const response = await authenticatedApiRequest<unknown>(
    `/recruiter/applications${queryString(query)}`,
    { signal },
  );
  return recruiterApplicationListResponseSchema.parse(response);
}

export async function getRecruiterJobApplicants(
  jobId: number,
  query: Partial<RecruiterApplicationListQuery> = {},
  signal?: AbortSignal,
) {
  const response = await authenticatedApiRequest<unknown>(
    `/recruiter/jobs/${jobId}/applicants${queryString(query)}`,
    { signal },
  );
  return recruiterApplicationListResponseSchema.parse(response);
}

export async function getRecruiterApplication(applicationId: number, signal?: AbortSignal) {
  const response = await authenticatedApiRequest<unknown>(
    `/recruiter/applications/${applicationId}`,
    { signal },
  );
  return recruiterApplicationDetailResponseSchema.parse(response);
}

export async function getRecruiterPipeline(jobId?: number, signal?: AbortSignal) {
  const response = await authenticatedApiRequest<unknown>(
    `/recruiter/pipeline${queryString({ jobId })}`,
    { signal },
  );
  return recruiterPipelineResponseSchema.parse(response);
}

export async function compareRecruiterApplications(applicationIds: number[], signal?: AbortSignal) {
  const response = await authenticatedApiRequest<unknown>('/recruiter/applications/compare', {
    method: 'POST',
    body: JSON.stringify({ applicationIds }),
    headers: { 'Content-Type': 'application/json' },
    signal,
  });
  return recruiterApplicationComparisonResponseSchema.parse(response).applications;
}

export async function updateRecruiterApplicationStage(applicationId: number, stage: string) {
  return authenticatedApiRequest<unknown>(`/recruiter/applications/${applicationId}/stage`, {
    method: 'PATCH',
    body: JSON.stringify({ stage }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function updateRecruiterApplicationStatus(applicationId: number, status: string) {
  return authenticatedApiRequest<unknown>(`/recruiter/applications/${applicationId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function updateRecruiterApplicationsStage(applicationIds: number[], stage: string) {
  return authenticatedApiRequest<unknown>('/recruiter/applications/bulk/stage', {
    method: 'PATCH',
    body: JSON.stringify({ applicationIds, stage }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function updateRecruiterApplicationsStatus(applicationIds: number[], status: string) {
  const response = await authenticatedApiRequest<unknown>('/recruiter/applications/bulk/status', {
    method: 'PATCH',
    body: JSON.stringify({ applicationIds, status }),
    headers: { 'Content-Type': 'application/json' },
  });
  return recruiterBulkApplicationStatusResponseSchema.parse(response);
}

export function useRecruiterDashboard() {
  const context = useRecruiterContext();
  return useQuery({
    queryKey: ['recruiter-dashboard', context.data?.user.id, context.data?.activeCompany?.id],
    queryFn: ({ signal }) => getRecruiterDashboard(signal),
    enabled: context.data?.activeCompany !== null && context.data?.activeCompany !== undefined,
  });
}

export function useRecruiterApplicationStageMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, stage }: { applicationId: number; stage: string }) =>
      updateRecruiterApplicationStage(applicationId, stage),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['recruiter-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter-pipeline'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter-applications'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter-candidates'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter-application'] }),
      ]);
    },
  });
}

export function useRecruiterApplicationStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, status }: { applicationId: number; status: string }) =>
      updateRecruiterApplicationStatus(applicationId, status),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['recruiter-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter-pipeline'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter-applications'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter-candidates'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter-application'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter-offers'] }),
      ]);
    },
  });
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
