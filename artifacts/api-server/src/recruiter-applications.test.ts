import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import express from "express";
import { afterEach, describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.PORT ??= "5000";
process.env.JWT_SECRET ??= "test-secret";

const {
  applicationEvents,
  applications,
  companyMembers,
  jobs,
  notificationOutbox,
} = await import("@workspace/db");
const { createRecruiterApplicationsRouter } = await import("./routes/recruiter-applications");
const { errorHandler } = await import("./middlewares/error");
const { generateAccessToken } = await import("./lib/auth");

const resumeId = "00000000-0000-4000-8000-000000000001.pdf";

function createFakeDatabase(authorized: boolean) {
  let currentPath = "";
  const application = {
    id: 41,
    status: "applied",
    stage: "applied",
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
    updatedAt: new Date("2026-10-01T00:00:00.000Z"),
    coverLetter: "Interested in this role.",
    candidate: {
      id: 7,
      name: "Candidate",
      headline: "Software engineer",
      location: "Cairo",
      skills: ["TypeScript"],
      yearsOfExperience: "5.0",
      avatarUrl: null,
    },
    job: { id: 12, title: "Engineer" },
    company: { id: 9, name: "Acme" },
  };
  const candidate = {
    id: 7,
    name: "Candidate",
    email: "candidate@example.com",
    avatarUrl: null,
    headline: "Software engineer",
    phone: null,
    location: "Cairo",
    education: null,
    experience: "Five years",
    skills: ["TypeScript"],
    summary: null,
    yearsOfExperience: "5.0",
    availability: null,
    portfolioUrl: null,
    linkedinUrl: null,
    githubUrl: null,
  };
  const history = [{
    id: 91,
    type: "application_created",
    previousStatus: null,
    newStatus: "applied",
    actorUserId: 70,
    actorName: "Candidate",
    metadata: null,
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
  }];
  const mutationEvents: Array<Record<string, unknown>> = [];
  let mutableStatus = "applied";
  let mutableStage = "applied";
  const database = {
    setCurrentPath(path: string) {
      currentPath = path;
    },
    select: (selection: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const applicationPathId = Number(currentPath.match(/^\/recruiter\/applications\/(\d+)/)?.[1]);
        const candidatePathId = Number(currentPath.match(/^\/recruiter\/candidates\/(\d+)/)?.[1]);
        const visibleApplication = authorized && applicationPathId === 41;
        const visibleCandidate = authorized && candidatePathId === 7;

        function rows(): unknown[] {
          if (table === applicationEvents) {
            return "total" in selection ? [{ total: authorized ? 1 : 0 }] : history;
          }
          if (currentPath === "/recruiter/dashboard") {
            if ("stage" in selection) return authorized ? [{ stage: "applied", total: 3 }] : [];
            if ("total" in selection) return [{ total: authorized ? 1 : 0 }];
          }
          if (table === jobs) {
            return authorized && (
              currentPath === "/recruiter/jobs/12/applicants" ||
              currentPath === "/recruiter/pipeline"
            ) ? [{ id: 12 }] : [];
          }
          if (table !== applications) return [];
          if ("total" in selection) return [{ total: authorized ? 1 : 0 }];
          if ("resumeUrl" in selection) {
            return visibleApplication
              ? [{
                  id: 41,
                  resumeUrl: `/api/candidates/profile/resume/${resumeId}`,
                  candidateUserId: 70,
                }]
              : [];
          }
          if ("resumeAvailable" in selection) {
            return authorized && applicationPathId === 41
              ? [{
                  id: 41,
                  status: mutableStatus,
                  stage: mutableStage,
                  resumeAvailable: `/private/${resumeId}`,
                  coverLetter: application.coverLetter,
                  notes: "Recruiter note",
                  aiScore: "87.5",
                  aiSummary: "Strong match",
                  rejectionReason: null,
                  createdAt: application.createdAt,
                  updatedAt: application.updatedAt,
                  candidate: {
                    id: 7,
                    name: "Candidate",
                    email: "candidate@example.com",
                    avatarUrl: null,
                    headline: "Software engineer",
                    phone: null,
                    location: "Cairo",
                    education: null,
                    experience: "Five years",
                    skills: ["TypeScript"],
                    summary: null,
                    yearsOfExperience: "5.0",
                    availability: null,
                    portfolioUrl: null,
                    linkedinUrl: null,
                    githubUrl: null,
                  },
                  job: { id: 12, title: "Engineer" },
                  company: { id: 9, name: "Acme" },
                }]
              : [];
          }
          if ("actorName" in selection) return history;
          if ("applicationId" in selection && currentPath === "/recruiter/pipeline") {
            return authorized
              ? [
                  { applicationId: 41, status: mutableStatus, stage: mutableStage, appliedAt: application.createdAt, updatedAt: application.updatedAt, candidate: { id: 7, name: "Candidate", headline: "Software engineer", avatarUrl: null }, job: { id: 12, title: "Engineer" } },
                  { applicationId: 42, status: "reviewing", stage: "screening", appliedAt: application.createdAt, updatedAt: application.updatedAt, candidate: { id: 8, name: "Candidate Two", headline: null, avatarUrl: null }, job: { id: 12, title: "Engineer" } },
                ]
              : [];
          }
          if ("applicationId" in selection && currentPath === "/recruiter/applications/compare") {
            return authorized
              ? [
                  { applicationId: 41, status: mutableStatus, stage: mutableStage, appliedAt: application.createdAt, aiScore: "87.5", aiSummary: "Strong match", candidate: { id: 7, name: "Candidate", email: "candidate@example.com", avatarUrl: null, headline: "Software engineer", location: "Cairo", skills: ["TypeScript"], summary: null, yearsOfExperience: "5.0" }, job: { id: 12, title: "Engineer" } },
                  { applicationId: 42, status: "reviewing", stage: "screening", appliedAt: application.createdAt, aiScore: null, aiSummary: null, candidate: { id: 8, name: "Candidate Two", email: "two@example.com", avatarUrl: null, headline: "Developer", location: "Cairo", skills: [], summary: null, yearsOfExperience: null }, job: { id: 12, title: "Engineer" } },
                ]
              : [];
          }
          if ("appliedAt" in selection && currentPath === "/recruiter/candidates/7") {
            return authorized
              ? [{
                  id: 41,
                  status: "applied",
                  stage: "applied",
                  appliedAt: application.createdAt,
                  updatedAt: application.updatedAt,
                  job: { id: 12, title: "Engineer" },
                }]
              : [];
          }
          if (currentPath === "/recruiter/candidates") {
            return authorized ? [{
              id: candidate.id,
              name: candidate.name,
              email: candidate.email,
              avatarUrl: candidate.avatarUrl,
              headline: candidate.headline,
              location: candidate.location,
              skills: candidate.skills,
              yearsOfExperience: candidate.yearsOfExperience,
              latestAppliedAt: application.createdAt,
              applicationCount: 1,
            }] : [];
          }
          if ("email" in selection) return visibleCandidate ? [candidate] : [];
          if (currentPath === "/recruiter/applications") return authorized ? [application] : [];
          if (currentPath === "/recruiter/jobs/12/applicants") return authorized ? [application] : [];
          return visibleApplication ? [{ id: 41 }] : [];
        }

        const builder = {
          innerJoin: () => builder,
          where: () => builder,
          orderBy: () => builder,
          groupBy: () => builder,
          limit: () => builder,
          offset: async () => rows(),
          then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
            Promise.resolve(rows()).then(resolve, reject),
        };
        return builder;
      },
    }),
    transaction: async (callback: (transaction: never) => Promise<unknown>) => {
      const transaction = {
        select: () => {
          let selectedTable: unknown;
          const builder = {
            innerJoin: () => builder,
            where: () => builder,
            for: () => builder,
            limit: async () => {
              if (selectedTable === applications && authorized) {
                return [{
                  id: 41,
                  status: mutableStatus,
                  stage: mutableStage,
                  candidateId: 7,
                  candidateUserId: 70,
                  companyId: 9,
                }];
              }
              if (selectedTable === companyMembers && authorized) return [{ role: "recruiter" }];
              return [];
            },
          };
          return {
            from: (table: unknown) => {
              selectedTable = table;
              return builder;
            },
          };
        },
        update: () => ({
          set: (values: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => {
                if (!authorized) return [];
                if (typeof values.status === "string") mutableStatus = values.status;
                if (typeof values.stage === "string") mutableStage = values.stage;
                return [{
                  id: 41,
                  status: mutableStatus,
                  stage: mutableStage,
                  resumeUrl: `/private/${resumeId}`,
                  coverLetter: application.coverLetter,
                  rejectionReason: null,
                  createdAt: application.createdAt,
                  updatedAt: values.updatedAt,
                }];
              },
            }),
          }),
        }),
        insert: (table: unknown) => ({
          values: (value: Record<string, unknown>) => {
            if (table === applicationEvents) {
              mutationEvents.push(value);
              return {
                returning: async () => [{ id: mutationEvents.length }],
              };
            }
            if (table === notificationOutbox) {
              return { onConflictDoNothing: async () => undefined };
            }
            throw new Error("Unexpected insert target");
          },
        }),
      };
      return callback(transaction as never);
    },
  };
  return { database, setCurrentPath: database.setCurrentPath, mutationEvents };
}

async function createTestServer(authorized: boolean) {
  const fake = createFakeDatabase(authorized);
  const storageCalls: Array<{ userId: number; resumeId: string }> = [];
  const resumeStorage = {
    upload: async () => resumeId,
    download: async (userId: number, storedResumeId: string) => {
      storageCalls.push({ userId, resumeId: storedResumeId });
      return { body: new Uint8Array([1, 2, 3]), contentType: "application/pdf" };
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    fake.setCurrentPath(req.path);
    next();
  });
  app.use(createRecruiterApplicationsRouter(fake.database as never, resumeStorage));
  app.use(errorHandler);

  const server = http.createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    server,
    url: `http://127.0.0.1:${address.port}`,
    storageCalls,
    mutationEvents: fake.mutationEvents,
  };
}

function tokenFor(userId: number, role: "candidate" | "recruiter" = "recruiter") {
  return generateAccessToken(userId, { role });
}

async function request(url: string, token?: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (token) headers.set("authorization", `Bearer ${token}`);
  return fetch(url, {
    ...init,
    headers,
  });
}

const servers: http.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

describe("protected recruiter application projections", () => {
  it("returns dashboard counts from authorized company records", async () => {
    const authorizedServer = await createTestServer(true);
    const unauthorizedServer = await createTestServer(false);
    servers.push(authorizedServer.server, unauthorizedServer.server);

    const authorizedResponse = await request(
      `${authorizedServer.url}/recruiter/dashboard`,
      tokenFor(30),
    );
    const authorizedBody = await authorizedResponse.json() as {
      activeJobs: number;
      totalApplications: number;
      totalCandidates: number;
      pendingReviews: number;
      scheduledInterviews: number;
      openOffers: number;
      pipelineByStage: Record<string, number>;
    };
    const unauthorizedResponse = await request(
      `${unauthorizedServer.url}/recruiter/dashboard`,
      tokenFor(30),
    );
    const unauthorizedBody = await unauthorizedResponse.json() as typeof authorizedBody;

    assert.equal(authorizedResponse.status, 200);
    assert.equal(authorizedBody.activeJobs, 1);
    assert.equal(authorizedBody.totalApplications, 1);
    assert.equal(authorizedBody.totalCandidates, 1);
    assert.equal(authorizedBody.pendingReviews, 1);
    assert.equal(authorizedBody.scheduledInterviews, 1);
    assert.equal(authorizedBody.openOffers, 1);
    assert.deepEqual(authorizedBody.pipelineByStage, {
      applied: 3,
      screening: 0,
      interview: 0,
      decision: 0,
      offer: 0,
      hired: 0,
      rejected: 0,
    });
    assert.equal(unauthorizedResponse.status, 200);
    assert.equal(unauthorizedBody.activeJobs, 0);
    assert.equal(unauthorizedBody.totalApplications, 0);
    assert.equal(unauthorizedBody.totalCandidates, 0);
  });

  it("returns company application candidates and history through authorized applications", async () => {
    const testServer = await createTestServer(true);
    servers.push(testServer.server);

    const listResponse = await request(`${testServer.url}/recruiter/candidates`, tokenFor(30));
    const listBody = await listResponse.json() as {
      candidates: Array<{ id: number; applicationCount: number }>;
    };
    const detailResponse = await request(`${testServer.url}/recruiter/candidates/7`, tokenFor(30));
    const detailBody = await detailResponse.json() as {
      email: string;
      applications: Array<{ id: number; job: { id: number } }>;
    };
    const historyResponse = await request(
      `${testServer.url}/recruiter/applications/41/events`,
      tokenFor(30),
    );
    const historyBody = await historyResponse.json() as {
      events: Array<{ type: string }>;
      pagination: { page: number; limit: number; total: number; totalPages: number };
    };

    assert.equal(listResponse.status, 200);
    assert.deepEqual(listBody.candidates.map(({ id }) => id), [7]);
    assert.equal(listBody.candidates[0].applicationCount, 1);
    assert.equal(detailResponse.status, 200);
    assert.equal(detailBody.email, "candidate@example.com");
    assert.deepEqual(detailBody.applications.map(({ id, job }) => [id, job.id]), [[41, 12]]);
    assert.equal(historyResponse.status, 200);
    assert.equal(historyBody.events[0].type, "application_created");
    assert.deepEqual(historyBody.pagination, { page: 1, limit: 20, total: 1, totalPages: 1 });
  });

  it("returns no candidate or application data without company-owned applications", async () => {
    const testServer = await createTestServer(false);
    servers.push(testServer.server);

    const listResponse = await request(`${testServer.url}/recruiter/candidates`, tokenFor(30));
    const listBody = await listResponse.json() as { candidates: unknown[] };
    const detailResponse = await request(`${testServer.url}/recruiter/candidates/7`, tokenFor(30));
    const resumeResponse = await request(
      `${testServer.url}/recruiter/applications/41/resume`,
      tokenFor(30),
    );
    const applicationResponse = await request(
      `${testServer.url}/recruiter/applications/41`,
      tokenFor(30),
    );

    assert.equal(listResponse.status, 200);
    assert.deepEqual(listBody.candidates, []);
    assert.equal(detailResponse.status, 404);
    assert.equal(resumeResponse.status, 404);
    assert.equal(applicationResponse.status, 404);
  });

  it("downloads the application snapshot resume using its candidate owner", async () => {
    const testServer = await createTestServer(true);
    servers.push(testServer.server);

    const response = await request(
      `${testServer.url}/recruiter/applications/41/resume`,
      tokenFor(30),
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.deepEqual(testServer.storageCalls, [{ userId: 70, resumeId }]);
  });

  it("lists job applicants only after validating job ownership and applies list controls", async () => {
    const authorizedServer = await createTestServer(true);
    const unauthorizedServer = await createTestServer(false);
    servers.push(authorizedServer.server, unauthorizedServer.server);

    const response = await request(
      `${authorizedServer.url}/recruiter/jobs/12/applicants?page=2&limit=5&status=applied&search=Candidate&sortBy=name&sortOrder=asc`,
      tokenFor(30),
    );
    const body = await response.json() as {
      applications: Array<{ id: number }>;
      pagination: { page: number; limit: number; total: number };
    };
    const unauthorizedResponse = await request(
      `${unauthorizedServer.url}/recruiter/jobs/12/applicants`,
      tokenFor(30),
    );

    assert.equal(response.status, 200);
    assert.deepEqual(body.applications.map(({ id }) => id), [41]);
    assert.deepEqual(body.pagination, { page: 2, limit: 5, total: 1, totalPages: 1 });
    assert.equal(unauthorizedResponse.status, 404);
  });

  it("returns authorized application detail with protected resume, history, notes, AI data and interviews", async () => {
    const testServer = await createTestServer(true);
    servers.push(testServer.server);

    const response = await request(
      `${testServer.url}/recruiter/applications/41`,
      tokenFor(30),
    );
    const body = await response.json() as {
      resumeUrl: string;
      notes: string;
      aiScore: number;
      interviews: unknown[];
      events: Array<{ type: string }>;
    };

    assert.equal(response.status, 200);
    assert.equal(body.resumeUrl, "/api/recruiter/applications/41/resume");
    assert.equal(body.notes, "Recruiter note");
    assert.equal(body.aiScore, 87.5);
    assert.deepEqual(body.interviews, []);
    assert.equal(body.events[0].type, "application_created");
  });

  it("aggregates the pipeline by status and stage within the recruiter company", async () => {
    const testServer = await createTestServer(true);
    const unauthorizedServer = await createTestServer(false);
    servers.push(testServer.server, unauthorizedServer.server);

    const response = await request(`${testServer.url}/recruiter/pipeline`, tokenFor(30));
    const body = await response.json() as {
      statusCounts: Record<string, number>;
      stages: Array<{ stage: string; count: number; applications: unknown[] }>;
    };
    const unauthorizedResponse = await request(
      `${unauthorizedServer.url}/recruiter/pipeline?jobId=12`,
      tokenFor(30),
    );

    assert.equal(response.status, 200);
    assert.equal(body.statusCounts.applied, 1);
    assert.equal(body.statusCounts.reviewing, 1);
    assert.deepEqual(
      body.stages.filter(({ count }) => count > 0).map(({ stage, count }) => [stage, count]),
      [["applied", 1], ["screening", 1]],
    );
    assert.equal(unauthorizedResponse.status, 404);
  });

  it("compares requested applications only when every ID is company-authorized", async () => {
    const authorizedServer = await createTestServer(true);
    const unauthorizedServer = await createTestServer(false);
    servers.push(authorizedServer.server, unauthorizedServer.server);
    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ applicationIds: [42, 41] }),
    };

    const response = await request(`${authorizedServer.url}/recruiter/applications/compare`, tokenFor(30), init);
    const body = await response.json() as { applications: Array<{ applicationId: number }> };
    const unauthorizedResponse = await request(
      `${unauthorizedServer.url}/recruiter/applications/compare`,
      tokenFor(30),
      init,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(body.applications.map(({ applicationId }) => applicationId), [42, 41]);
    assert.equal(unauthorizedResponse.status, 404);
  });

  it("records valid single stage changes and rejects invalid stage transitions", async () => {
    const testServer = await createTestServer(true);
    servers.push(testServer.server);

    const response = await request(
      `${testServer.url}/recruiter/applications/41/stage`,
      tokenFor(30),
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ stage: "screening" }) },
    );
    const invalidResponse = await request(
      `${testServer.url}/recruiter/applications/41/stage`,
      tokenFor(30),
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ stage: "hired" }) },
    );

    assert.equal(response.status, 200);
    assert.equal(invalidResponse.status, 409);
    assert.equal(testServer.mutationEvents.length, 1);
    assert.equal(testServer.mutationEvents[0].type, "stage_changed");
    assert.deepEqual(testServer.mutationEvents[0].metadata, {
      previousStage: "applied",
      newStage: "screening",
    });
  });

  it("returns isolated partial bulk failures for invalid IDs and duplicates", async () => {
    const testServer = await createTestServer(true);
    servers.push(testServer.server);

    const response = await request(
      `${testServer.url}/recruiter/applications/bulk/status`,
      tokenFor(30),
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ applicationIds: [41, 41], status: "reviewing" }),
      },
    );
    const body = await response.json() as {
      succeededApplicationIds: number[];
      failedApplications: Array<{ applicationId: number; code: string }>;
    };

    assert.equal(response.status, 200);
    assert.deepEqual(body.succeededApplicationIds, [41]);
    assert.deepEqual(body.failedApplications.map(({ applicationId, code }) => [applicationId, code]), [
      [41, "DUPLICATE_APPLICATION_ID"],
    ]);
    assert.equal(testServer.mutationEvents.length, 1);
    assert.equal(testServer.mutationEvents[0].type, "status_changed");
  });

  it("does not allow bulk mutation of applications outside the recruiter's company", async () => {
    const testServer = await createTestServer(false);
    servers.push(testServer.server);

    const response = await request(
      `${testServer.url}/recruiter/applications/bulk/status`,
      tokenFor(30),
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ applicationIds: [41], status: "reviewing" }),
      },
    );
    const body = await response.json() as {
      succeededApplicationIds: number[];
      failedApplications: Array<{ applicationId: number; code: string }>;
    };

    assert.equal(response.status, 200);
    assert.deepEqual(body.succeededApplicationIds, []);
    assert.deepEqual(body.failedApplications, [{ applicationId: 41, code: "APPLICATION_NOT_FOUND", message: "Application not found" }]);
    assert.equal(testServer.mutationEvents.length, 0);
  });

  it("does not grant candidate accounts recruiter projection access or permit ID guessing", async () => {
    const testServer = await createTestServer(true);
    servers.push(testServer.server);

    assert.equal(
      (await request(`${testServer.url}/recruiter/candidates`, tokenFor(70, "candidate"))).status,
      403,
    );
    assert.equal(
      (await request(`${testServer.url}/recruiter/candidates/8`, tokenFor(30))).status,
      404,
    );
    assert.equal(
      (await request(`${testServer.url}/recruiter/applications/42/events`, tokenFor(30))).status,
      404,
    );
    assert.equal(
      (await request(`${testServer.url}/recruiter/applications/not-an-id/events`, tokenFor(30))).status,
      400,
    );
    assert.equal(
      (await request(`${testServer.url}/recruiter/applications/41/events?page=0`, tokenFor(30))).status,
      400,
    );
  });
});
