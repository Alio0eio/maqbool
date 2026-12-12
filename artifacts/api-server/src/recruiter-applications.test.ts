import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import express from "express";
import { afterEach, describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.PORT ??= "5000";
process.env.JWT_SECRET ??= "test-secret";

const { applicationEvents, applications } = await import("@workspace/db");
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
          if ("actorName" in selection) return history;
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
            }] : [];
          }
          if ("email" in selection) return visibleCandidate ? [candidate] : [];
          if (currentPath === "/recruiter/applications") return authorized ? [application] : [];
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
  };
  return { database, setCurrentPath: database.setCurrentPath };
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
  return { server, url: `http://127.0.0.1:${address.port}`, storageCalls };
}

function tokenFor(userId: number, role: "candidate" | "recruiter" = "recruiter") {
  return generateAccessToken(userId, { role });
}

async function request(url: string, token?: string) {
  return fetch(url, {
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
  });
}

const servers: http.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

describe("protected recruiter application projections", () => {
  it("returns company application candidates and history through authorized applications", async () => {
    const testServer = await createTestServer(true);
    servers.push(testServer.server);

    const listResponse = await request(`${testServer.url}/recruiter/candidates`, tokenFor(30));
    const listBody = await listResponse.json() as { candidates: Array<{ id: number }> };
    const detailResponse = await request(`${testServer.url}/recruiter/candidates/7`, tokenFor(30));
    const detailBody = await detailResponse.json() as { email: string };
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
    assert.equal(detailResponse.status, 200);
    assert.equal(detailBody.email, "candidate@example.com");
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

    assert.equal(listResponse.status, 200);
    assert.deepEqual(listBody.candidates, []);
    assert.equal(detailResponse.status, 404);
    assert.equal(resumeResponse.status, 404);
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
