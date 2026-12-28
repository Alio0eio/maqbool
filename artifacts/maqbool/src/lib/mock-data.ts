import type { ActivityItem } from "@workspace/api-client-react";
export type { ActivityItem } from "@workspace/api-client-react";

export const MOCK_ACTIVITY: ActivityItem[] = [
  {
    id: 501,
    type: "application_stage_change",
    description: "Alex Rivera moved to Interview stage for Senior Product Designer",
    createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 502,
    type: "interview_completed",
    description: "Sam Taylor completed Live Video interview for Frontend Engineer",
    createdAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 503,
    type: "job_published",
    description: "Senior Product Designer role was published",
    createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 504,
    type: "candidate_shortlisted",
    description: "Jamie Chen was shortlisted for UX Researcher",
    createdAt: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 505,
    type: "offer_accepted",
    description: "Sam Taylor accepted the offer for Frontend Engineer",
    createdAt: new Date(Date.now() - 32 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 506,
    type: "application_rejected",
    description: "Morgan Lee's application for Senior Product Designer was declined",
    createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 507,
    type: "job_published",
    description: "UX Researcher role was published",
    createdAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 508,
    type: "interview_scheduled",
    description: "Async video interview sent to Alex Rivera for Senior Product Designer",
    createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
  },
];

export const SCREENING_QUESTIONS = [
  { id: 1, question: 'Do you have experience with B2B enterprise SaaS platforms?', type: 'yes_no', required: true },
  { id: 2, question: 'Please share a link to your portfolio.', type: 'text', required: true },
  { id: 3, question: 'How many years of experience do you have with Figma?', type: 'text', required: false },
  { id: 4, question: 'Are you comfortable working in a hybrid environment (3 days/week in office)?', type: 'yes_no', required: true },
  { id: 5, question: 'What is your expected salary range?', type: 'text', required: false },
];

