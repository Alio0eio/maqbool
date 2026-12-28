import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  createRecruiterOffer,
  getCandidateOffer,
  getConversationMessages,
  getConversations,
  getNotifications,
  getRecruiterOffer,
  getRecruiterOffers,
  markAllNotificationsRead,
  markConversationRead,
  markNotificationRead,
  respondToCandidateOffer,
  sendRecruiterOffer,
  sendConversationMessage,
  updateRecruiterOffer,
  withdrawRecruiterOffer,
} from "./workflow-api";
import {
  updateRecruiterApplicationStatus,
  updateRecruiterApplicationsStatus,
} from "./recruiter-api";

const originalFetch = globalThis.fetch;
const originalRandomUUID = globalThis.crypto.randomUUID;

afterEach(() => {
  globalThis.fetch = originalFetch;
  Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: originalRandomUUID });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function offerResponse(overrides: Record<string, unknown> = {}) {
  return {
    id: 8,
    applicationId: 3,
    status: "sent",
    salary: "125000.00",
    currency: "USD",
    employmentType: "full_time",
    proposedStartDate: "2027-01-15",
    expiresAt: "2027-01-10T00:00:00.000Z",
    message: "Welcome",
    previousApplicationStatus: "interviewing",
    sentAt: "2026-12-20T12:00:00.000Z",
    respondedAt: null,
    candidateResponseMessage: null,
    createdAt: "2026-12-20T11:00:00.000Z",
    updatedAt: "2026-12-20T12:00:00.000Z",
    ...overrides,
  };
}

describe("workflow API integrations", () => {
  it("uses the shared conversation and message contracts, including idempotency and read receipts", async () => {
    const requests: Array<{ url: string; method: string; headers: Headers; body?: string }> = [];
    Object.defineProperty(globalThis.crypto, "randomUUID", {
      configurable: true,
      value: () => "message-key-123",
    });
    globalThis.fetch = async (input, init) => {
      requests.push({
        url: String(input),
        method: init?.method ?? "GET",
        headers: new Headers(init?.headers),
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      if (String(input).endsWith("/conversations")) {
        return jsonResponse([{
          id: 5,
          applicationId: 3,
          participants: [{ id: 11, name: "Candidate", role: "candidate", email: "candidate@example.com", avatarUrl: null }],
          unreadCount: 2,
          relatedJobTitle: "Designer",
          createdAt: "2026-12-20T10:00:00.000Z",
        }]);
      }
      if (String(input).includes("/messages?")) {
        return jsonResponse([{
          id: 9,
          conversationId: 5,
          senderId: 11,
          sender: { id: 11, name: "Candidate", avatarUrl: null },
          content: "Hello",
          read: true,
          readAt: "2026-12-20T10:05:00.000Z",
          createdAt: "2026-12-20T10:00:00.000Z",
        }]);
      }
      return jsonResponse({
        id: 10,
        conversationId: 5,
        senderId: 22,
        sender: { id: 22, name: "Recruiter", avatarUrl: null },
        content: "Reply",
        read: false,
        readAt: null,
        createdAt: "2026-12-20T10:10:00.000Z",
      }, 201);
    };

    const conversations = await getConversations();
    const messages = await getConversationMessages(conversations[0].id);
    const sent = await sendConversationMessage(5, " Reply ");

    assert.equal(conversations[0].unreadCount, 2);
    assert.equal(messages[0].read, true);
    assert.equal(sent.content, "Reply");
    assert.match(requests[1].url, /\/conversations\/5\/messages\?limit=100$/);
    assert.equal(requests[2].method, "POST");
    assert.equal(requests[2].headers.get("Idempotency-Key"), "message-key-123");
    assert.deepEqual(JSON.parse(requests[2].body ?? "{}"), { content: " Reply " });
  });

  it("follows notification cursors and validates the user-scoped records", async () => {
    const urls: string[] = [];
    const notifications = Array.from({ length: 100 }, (_, index) => ({
      id: 201 - index,
      userId: 4,
      type: "message",
      title: "New message",
      body: "You have a message.",
      read: false,
      actionUrl: "/messages?conversationId=5",
      createdAt: "2026-12-20T10:00:00.000Z",
    }));
    globalThis.fetch = async (input) => {
      const url = String(input);
      urls.push(url);
      return jsonResponse(url.includes("beforeId=") ? [{ ...notifications[0], id: 101 }] : notifications);
    };

    const result = await getNotifications();

    assert.equal(result.length, 101);
    assert.ok(urls[1].includes("beforeId=102"));
  });

  it("uses candidate offer-detail and response routes and recruiter draft payloads", async () => {
    const requests: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = async (input, init) => {
      requests.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return jsonResponse(offerResponse({
        status: requests.length === 2 ? "declined" : requests.length === 3 ? "draft" : "sent",
        createdByUserId: 22,
        candidateResponseMessage: requests.length === 2 ? "Another role" : null,
      }));
    };

    const offer = await getCandidateOffer(8);
    const declined = await respondToCandidateOffer(8, "decline", " Another role ");
    const draft = await createRecruiterOffer(3, {
      salary: 125000,
      currency: "USD",
      employmentType: "full_time",
      message: "Welcome",
    });

    assert.equal(offer.id, 8);
    assert.equal(declined.status, "declined");
    assert.equal(draft.status, "draft");
    assert.equal(requests[0].url, "/api/candidates/offers/8");
    assert.equal(requests[1].url, "/api/candidates/offers/8/decline");
    assert.deepEqual(JSON.parse(requests[1].body ?? "{}"), { responseMessage: "Another role" });
    assert.equal(requests[2].url, "/api/recruiter/applications/3/offers");
    assert.deepEqual(JSON.parse(requests[2].body ?? "{}"), {
      salary: 125000,
      currency: "USD",
      employmentType: "full_time",
      message: "Welcome",
    });
  });

  it("integrates recruiter offer lifecycle, candidate acceptance, and status transitions with their API contracts", async () => {
    const requests: Array<{ url: string; method: string; headers: Headers; body?: string }> = [];
    const responses = [
      [offerResponse()],
      offerResponse(),
      offerResponse({ status: "draft" }),
      offerResponse(),
      offerResponse({ status: "withdrawn" }),
      offerResponse({ status: "accepted" }),
      { applications: [], succeededApplicationIds: [3], failedApplications: [] },
      { id: 3, status: "reviewing" },
    ];
    globalThis.fetch = async (input, init) => {
      requests.push({
        url: String(input),
        method: init?.method ?? "GET",
        headers: new Headers(init?.headers),
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return jsonResponse(responses[requests.length - 1]);
    };

    await getRecruiterOffers(3);
    await getRecruiterOffer(8);
    await updateRecruiterOffer(8, { salary: 130000, currency: "USD" });
    await sendRecruiterOffer(8);
    await withdrawRecruiterOffer(8);
    await respondToCandidateOffer(8, "accept");
    const bulkResult = await updateRecruiterApplicationsStatus([3], "reviewing");
    await updateRecruiterApplicationStatus(3, "reviewing");

    assert.deepEqual(requests.map(({ url, method }) => [url, method]), [
      ["/api/recruiter/applications/3/offers", "GET"],
      ["/api/recruiter/offers/8", "GET"],
      ["/api/recruiter/offers/8", "PATCH"],
      ["/api/recruiter/offers/8/send", "POST"],
      ["/api/recruiter/offers/8/withdraw", "POST"],
      ["/api/candidates/offers/8/accept", "POST"],
      ["/api/recruiter/applications/bulk/status", "PATCH"],
      ["/api/recruiter/applications/3/status", "PATCH"],
    ]);
    assert.deepEqual(JSON.parse(requests[2].body ?? "{}"), { salary: 130000, currency: "USD" });
    assert.deepEqual(JSON.parse(requests[6].body ?? "{}"), { applicationIds: [3], status: "reviewing" });
    assert.deepEqual(JSON.parse(requests[7].body ?? "{}"), { status: "reviewing" });
    assert.deepEqual(bulkResult.succeededApplicationIds, [3]);
  });

  it("marks conversations and notifications read through the shared authenticated endpoints", async () => {
    const requests: Array<{ url: string; method: string }> = [];
    globalThis.fetch = async (input, init) => {
      requests.push({ url: String(input), method: init?.method ?? "GET" });
      return jsonResponse({ success: true });
    };

    await markConversationRead(5);
    await markNotificationRead(6);
    await markAllNotificationsRead();

    assert.deepEqual(requests, [
      { url: "/api/conversations/5/read", method: "POST" },
      { url: "/api/notifications/6/read", method: "POST" },
      { url: "/api/notifications/read-all", method: "POST" },
    ]);
  });

  it("rejects malformed backend message and offer responses instead of returning success-shaped data", async () => {
    globalThis.fetch = async () => jsonResponse([{ id: "bad" }]);
    await assert.rejects(getConversationMessages(5));

    globalThis.fetch = async () => jsonResponse(offerResponse({ salary: 125000 }));
    await assert.rejects(getCandidateOffer(8));
  });
});
