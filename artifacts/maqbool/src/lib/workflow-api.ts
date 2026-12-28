import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  offerListResponseSchema,
  offerResponseSchema,
  type CreateOfferInput,
  type OfferResponse,
  type UpdateDraftOfferInput,
} from "@workspace/api-zod/offers";
import {
  inboxConversationListResponseSchema,
  inboxMessageListResponseSchema,
  inboxMessageResponseSchema,
  inboxNotificationListResponseSchema,
  type InboxConversationResponse,
  type InboxMessageResponse,
  type InboxNotificationResponse,
} from "@workspace/api-zod/inbox";
import { authenticatedApiRequest } from "./authenticated-api";

export type Offer = OfferResponse;
export type InboxMessage = InboxMessageResponse;
export type InboxConversation = InboxConversationResponse;
export type InboxNotification = InboxNotificationResponse;

export const conversationsQueryKey = (userId: number) => ["inbox-conversations", userId] as const;
export const conversationMessagesQueryKey = (userId: number, conversationId: number) =>
  ["inbox-messages", userId, conversationId] as const;
export const notificationsQueryKey = (userId: number) => ["inbox-notifications", userId] as const;
export const candidateOffersQueryKey = (userId: number) => ["candidate-offers", userId] as const;
export const candidateOfferQueryKey = (userId: number, offerId: number) =>
  ["candidate-offer", userId, offerId] as const;
export const recruiterOffersQueryKey = (userId: number, applicationId: number) =>
  ["recruiter-offers", userId, applicationId] as const;
export const recruiterOfferQueryKey = (userId: number, offerId: number) =>
  ["recruiter-offer", userId, offerId] as const;

export function notificationHref(actionUrl: string, role: "candidate" | "recruiter"): string {
  if (actionUrl.startsWith("/candidate/") || actionUrl.startsWith("/recruiter/")) return actionUrl;
  if (actionUrl.startsWith("/messages")) return `/${role}${actionUrl}`;
  if (actionUrl.startsWith("/applications/")) return `/${role}${actionUrl}`;
  if (actionUrl.startsWith("/interviews")) return `/${role}${actionUrl}`;
  if (actionUrl.startsWith("/offers")) {
    return role === "recruiter" ? "/recruiter/offers" : "/candidate/dashboard";
  }
  return actionUrl;
}

export async function getConversations(signal?: AbortSignal): Promise<InboxConversation[]> {
  const response = await authenticatedApiRequest<unknown>("/conversations", { signal });
  return inboxConversationListResponseSchema.parse(response);
}

export async function getConversationMessages(
  conversationId: number,
  signal?: AbortSignal,
): Promise<InboxMessage[]> {
  const response = await authenticatedApiRequest<unknown>(
    `/conversations/${conversationId}/messages?limit=100`,
    { signal },
  );
  return inboxMessageListResponseSchema.parse(response);
}

export async function sendConversationMessage(
  conversationId: number,
  content: string,
  idempotencyKey: string = globalThis.crypto.randomUUID(),
): Promise<InboxMessage> {
  const response = await authenticatedApiRequest<unknown>(`/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ content }),
  });
  return inboxMessageResponseSchema.parse(response);
}

export async function markConversationRead(conversationId: number): Promise<void> {
  await authenticatedApiRequest<unknown>(`/conversations/${conversationId}/read`, { method: "POST" });
}

export async function getNotifications(signal?: AbortSignal): Promise<InboxNotification[]> {
  const all: InboxNotification[] = [];
  let beforeId: number | undefined;
  while (true) {
    const query = new URLSearchParams({ limit: "100" });
    if (beforeId !== undefined) query.set("beforeId", String(beforeId));
    const response = await authenticatedApiRequest<unknown>(`/notifications?${query}`, { signal });
    const page = inboxNotificationListResponseSchema.parse(response);
    all.push(...page);
    if (page.length < 100) return all;
    const nextBeforeId = page[page.length - 1]?.id;
    if (nextBeforeId === undefined || nextBeforeId === beforeId) {
      throw new Error("The notifications service returned an invalid cursor.");
    }
    beforeId = nextBeforeId;
  }
}

export async function markNotificationRead(notificationId: number): Promise<void> {
  await authenticatedApiRequest<unknown>(`/notifications/${notificationId}/read`, { method: "POST" });
}

export async function markAllNotificationsRead(): Promise<void> {
  await authenticatedApiRequest<unknown>("/notifications/read-all", { method: "POST" });
}

export async function getRecruiterOffers(applicationId: number, signal?: AbortSignal): Promise<Offer[]> {
  const response = await authenticatedApiRequest<unknown>(
    `/recruiter/applications/${applicationId}/offers`,
    { signal },
  );
  return offerListResponseSchema.parse(response);
}

export async function getCandidateOffers(signal?: AbortSignal): Promise<Offer[]> {
  const response = await authenticatedApiRequest<unknown>("/candidates/offers", { signal });
  return offerListResponseSchema.parse(response);
}

export async function getRecruiterOffer(offerId: number, signal?: AbortSignal): Promise<Offer> {
  const response = await authenticatedApiRequest<unknown>(`/recruiter/offers/${offerId}`, { signal });
  return offerResponseSchema.parse(response);
}

export async function getCandidateOffer(offerId: number, signal?: AbortSignal): Promise<Offer> {
  const response = await authenticatedApiRequest<unknown>(`/candidates/offers/${offerId}`, { signal });
  return offerResponseSchema.parse(response);
}

export async function createRecruiterOffer(applicationId: number, terms: CreateOfferInput): Promise<Offer> {
  const response = await authenticatedApiRequest<unknown>(
    `/recruiter/applications/${applicationId}/offers`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(terms) },
  );
  return offerResponseSchema.parse(response);
}

export async function updateRecruiterOffer(offerId: number, terms: UpdateDraftOfferInput): Promise<Offer> {
  const response = await authenticatedApiRequest<unknown>(`/recruiter/offers/${offerId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(terms),
  });
  return offerResponseSchema.parse(response);
}

export async function sendRecruiterOffer(offerId: number): Promise<Offer> {
  const response = await authenticatedApiRequest<unknown>(`/recruiter/offers/${offerId}/send`, { method: "POST" });
  return offerResponseSchema.parse(response);
}

export async function withdrawRecruiterOffer(offerId: number): Promise<Offer> {
  const response = await authenticatedApiRequest<unknown>(`/recruiter/offers/${offerId}/withdraw`, { method: "POST" });
  return offerResponseSchema.parse(response);
}

export async function respondToCandidateOffer(
  offerId: number,
  responseType: "accept" | "decline",
  responseMessage?: string,
): Promise<Offer> {
  const response = await authenticatedApiRequest<unknown>(
    `/candidates/offers/${offerId}/${responseType}`,
    {
      method: "POST",
      ...(responseType === "decline"
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ responseMessage: responseMessage?.trim() || null }),
          }
        : {}),
    },
  );
  return offerResponseSchema.parse(response);
}

export function useNotifications(userId: number | undefined) {
  return useQuery({
    queryKey: notificationsQueryKey(userId ?? 0),
    queryFn: ({ signal }) => getNotifications(signal),
    enabled: userId !== undefined,
  });
}

export function useNotificationMutations(userId: number | undefined) {
  const queryClient = useQueryClient();
  const invalidateNotifications = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: notificationsQueryKey(userId ?? 0) }),
    ]);
  return {
    markRead: useMutation({ mutationFn: markNotificationRead, onSuccess: invalidateNotifications }),
    markAllRead: useMutation({ mutationFn: markAllNotificationsRead, onSuccess: invalidateNotifications }),
  };
}

export function useCandidateOffers(userId: number | undefined) {
  return useQuery({
    queryKey: candidateOffersQueryKey(userId ?? 0),
    queryFn: ({ signal }) => getCandidateOffers(signal),
    enabled: userId !== undefined,
  });
}
