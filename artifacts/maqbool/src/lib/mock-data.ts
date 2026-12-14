import type {
  User as ApiUser,
  Notification,
  Message,
  Conversation,
  ActivityItem,
} from "@workspace/api-client-react";

export type {
  Notification,
  Message,
  Conversation,
  ActivityItem,
} from "@workspace/api-client-react";

export type User = ApiUser & { title?: string };
export type Role = User["role"];

export const MOCK_USERS: Record<string, User> = {
  recruiter: {
    id: 1,
    email: "sarah.jenkins@stratos.com",
    role: "recruiter",
    name: "Sarah Jenkins",
    avatarUrl: "https://api.dicebear.com/7.x/initials/svg?seed=SJ&backgroundColor=00236f&textColor=ffffff",
    createdAt: new Date().toISOString(),
  },
  candidate: {
    id: 2,
    email: "alex.rivera@example.com",
    role: "candidate",
    name: "Alex Rivera",
    avatarUrl: "https://api.dicebear.com/7.x/initials/svg?seed=AR&backgroundColor=0058be&textColor=ffffff",
    createdAt: new Date().toISOString(),
  }
};

export const MOCK_NOTIFICATIONS: Notification[] = [
  {
    id: 1,
    userId: 2,
    type: "interview_invite",
    title: "Interview Invitation",
    body: "You have been invited to a video interview for Senior Product Designer at Stratos Financial.",
    read: false,
    createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    actionUrl: "/candidate/interviews/401"
  },
  {
    id: 2,
    userId: 2,
    type: "application_update",
    title: "Application Viewed",
    body: "Your application for Frontend Engineer has been viewed by the recruiter.",
    read: true,
    createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    actionUrl: "/candidate/dashboard"
  }
];

export interface MockConversation extends Conversation {
  messages: Message[];
}

export const MOCK_CONVERSATIONS: MockConversation[] = [
  {
    id: 1,
    participants: [MOCK_USERS.recruiter, MOCK_USERS.candidate],
    relatedJobTitle: "Senior Product Designer",
    unreadCount: 1,
    createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    lastMessage: {
      id: 102,
      conversationId: 1,
      senderId: MOCK_USERS.recruiter.id,
      sender: MOCK_USERS.recruiter,
      content: "Looking forward to your async interview submission. Let me know if you need any clarification.",
      read: false,
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    },
    messages: [
      {
        id: 101,
        conversationId: 1,
        senderId: MOCK_USERS.candidate.id,
        sender: MOCK_USERS.candidate,
        content: "Hi Sarah, thanks for the invite! Quick question — should the walkthrough cover the whole case study or just the final designs?",
        read: true,
        createdAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
      },
      {
        id: 102,
        conversationId: 1,
        senderId: MOCK_USERS.recruiter.id,
        sender: MOCK_USERS.recruiter,
        content: "Looking forward to your async interview submission. Let me know if you need any clarification.",
        read: false,
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      },
    ],
  },
  {
    id: 2,
    participants: [MOCK_USERS.recruiter, MOCK_USERS.candidate],
    relatedJobTitle: "Senior Product Designer",
    unreadCount: 0,
    createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
    lastMessage: {
      id: 201,
      conversationId: 2,
      senderId: MOCK_USERS.recruiter.id,
      sender: MOCK_USERS.recruiter,
      content: "Your application has moved to the next stage. Please review the updated timeline.",
      read: true,
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    },
    messages: [
      {
        id: 201,
        conversationId: 2,
        senderId: MOCK_USERS.recruiter.id,
        sender: MOCK_USERS.recruiter,
        content: "Your application has moved to the next stage. Please review the updated timeline.",
        read: true,
        createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      },
    ],
  },
];

export function getConversationsFor(userId: number | undefined) {
  if (!userId) return [];
  return MOCK_CONVERSATIONS.filter(c => c.participants.some(p => p.id === userId));
}

export function otherParticipant(conversation: MockConversation, userId: number | undefined) {
  return conversation.participants.find(p => p.id !== userId) ?? conversation.participants[0];
}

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

export const USERS = Object.values(MOCK_USERS);

export const SCREENING_QUESTIONS = [
  { id: 1, question: 'Do you have experience with B2B enterprise SaaS platforms?', type: 'yes_no', required: true },
  { id: 2, question: 'Please share a link to your portfolio.', type: 'text', required: true },
  { id: 3, question: 'How many years of experience do you have with Figma?', type: 'text', required: false },
  { id: 4, question: 'Are you comfortable working in a hybrid environment (3 days/week in office)?', type: 'yes_no', required: true },
  { id: 5, question: 'What is your expected salary range?', type: 'text', required: false },
];

export const RECRUITER_NOTIFICATIONS = [
  { id: 1, type: 'application_update', title: 'New Application', body: 'Jamie Chen applied for UX Researcher.', read: false, createdAt: new Date(Date.now() - 30 * 60 * 1000).toISOString() },
  { id: 2, type: 'interview_invite', title: 'Interview Completed', body: 'Sam Taylor completed their async interview for Frontend Engineer.', read: false, createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() },
  { id: 3, type: 'offer_received', title: 'Offer Accepted', body: 'Sam Taylor accepted the offer for Frontend Engineer.', read: true, createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() },
  { id: 4, type: 'message', title: 'New Message', body: 'Alex Rivera sent you a message about the Senior Product Designer role.', read: true, createdAt: new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString() },
  { id: 5, type: 'system', title: 'Weekly Digest', body: 'Your pipeline summary for this week is ready.', read: true, createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString() },
];

