import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import { afterEach, describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.PORT ??= "5000";
process.env.JWT_SECRET ??= "test-secret";
process.env.NODE_ENV ??= "test";

const { default: express } = await import("express");
const { companies, companyMembers, jobScreeningQuestions, jobs } = await import("@workspace/db");
const { generateAccessToken } = await import("./lib/auth");
const { createRecruiterRouter } = await import("./routes/recruiter");
const { errorHandler } = await import("./middlewares/error");

type TestJob = Record<string, unknown> & {
  id: number;
  companyId: number;
  title: string;
  location: string;
  locationType: "remote" | "hybrid" | "onsite";
  type: "full_time" | "part_time" | "contract" | "internship";
  description: string | null;
  status: "draft" | "published" | "closed" | "paused";
  version: number;
  viewCount: number;
  skills: string[];
  postedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function getNumericParams(condition: unknown): number[] {
  if (!condition || typeof condition !== "object") return [];
  if (Array.isArray(condition)) return condition.flatMap(getNumericParams);
  if ("value" in condition && typeof condition.value === "number") return [condition.value];
  const chunks = "queryChunks" in condition ? condition.queryChunks as unknown[] : [];
  return chunks.flatMap(getNumericParams);
}

function getColumnNames(condition: unknown): string[] {
  if (!condition || typeof condition !== "object") return [];
  if (Array.isArray(condition)) return condition.flatMap(getColumnNames);
  const record = condition as Record<string, unknown>;
  const columnName =
    typeof record.name === "string" && "table" in record ? [record.name] : [];
  const chunks = Array.isArray(record.queryChunks) ? record.queryChunks : [];
  return [...columnName, ...chunks.flatMap(getColumnNames)];
}

function createDatabase() {
  const company = { id: 10, name: "Company A" };
  const member = {
    membershipId: 1,
    companyId: 10,
    companyName: "Company A",
    role: "recruiter",
    status: "active",
  };
  const state: { jobs: TestJob[]; nextId: number } = { jobs: [], nextId: 100 };
  const conditions: unknown[] = [];

  function select(selection?: Record<string, unknown>) {
    let table: unknown;
    let condition: unknown;
    let order: unknown[] = [];
    let limitValue: number | undefined;
    let offsetValue = 0;
    const resolve = () => {
      const params = getNumericParams(condition);
      if (table === companyMembers) return [member].filter(() => params.includes(1));
      if (table === companies) return [company].filter(() => params.includes(10));
      if (table === jobs) {
        const rows = state.jobs.filter((job) =>
          (params.length === 0 || params.includes(job.id) || params.includes(job.companyId)) &&
          (condition === undefined || params.includes(job.id) || params.includes(job.companyId)),
        );
        if (order.length > 0) rows.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
        return "count" in (selection ?? {}) ? [{ count: rows.length }] : rows;
      }
      if (table === jobScreeningQuestions) return [];
      return [];
    };
    const builder = {
      from(value: unknown) { table = value; return builder; },
      innerJoin() { return builder; },
      where(value: unknown) { condition = value; conditions.push(value); return builder; },
      orderBy(...values: unknown[]) { order = values; return builder; },
      limit(value: number) { limitValue = value; return builder; },
      offset(value: number) { offsetValue = value; return builder; },
      then: (fulfilled: (value: unknown[]) => unknown, rejected?: (reason: unknown) => unknown) =>
        Promise.resolve(
          resolve().slice(
            offsetValue,
            limitValue === undefined ? undefined : offsetValue + limitValue,
          ),
        ).then(fulfilled, rejected),
    };
    return builder;
  }

  function insert(table: unknown) {
    let values: Record<string, unknown> = {};
    const builder = {
      values(next: Record<string, unknown>) { values = next; return builder; },
      returning: async () => {
        if (table !== jobs) return [];
        const now = new Date();
        const created: TestJob = {
          ...values,
          id: state.nextId++,
          title: String(values.title),
          companyId: Number(values.companyId),
          location: String(values.location),
          locationType: values.locationType as TestJob["locationType"],
          type: values.type as TestJob["type"],
          description: (values.description as string | null | undefined) ?? null,
          status: "draft",
          version: 1,
          viewCount: 0,
          skills: (values.skills as string[] | undefined) ?? [],
          postedAt: null,
          closedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        state.jobs.push(created);
        return [created];
      },
    };
    return builder;
  }

  function update(table: unknown) {
    let values: Record<string, unknown> = {};
    let condition: unknown;
    const builder = {
      set(next: Record<string, unknown>) { values = next; return builder; },
      where(next: unknown) { condition = next; return builder; },
      returning: async () => {
        if (table !== jobs) return [];
        const params = getNumericParams(condition);
        const job = state.jobs.find((candidate) =>
          params.includes(candidate.id) &&
          params.includes(candidate.companyId) &&
          params.includes(candidate.version),
        );
        if (!job) return [];
        const nextValues = { ...values };
        if ("version" in nextValues) nextValues.version = job.version + 1;
        Object.assign(job, nextValues);
        return [job];
      },
    };
    return builder;
  }

  const database = {
    select,
    insert,
    update,
    delete: () => { throw new Error("Not implemented in this test"); },
    transaction: async <T>(callback: (transaction: never) => Promise<T>) =>
      callback(database as never),
  };
  return { database, state, conditions };
}

async function createServer() {
  const fake = createDatabase();
  const app = express();
  app.use(express.json());
  app.use(createRecruiterRouter(fake.database as never));
  app.use(errorHandler);
  const server = http.createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    ...fake,
    server,
    url: `http://127.0.0.1:${address.port}`,
    token: generateAccessToken(1, { role: "recruiter" }),
  };
}

const servers: http.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

const headers = (token: string) => ({
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
});

describe("recruiter job authoring and lifecycle", () => {
  it("searches recruiter jobs by title, department, location, and skills", async () => {
    const testServer = await createServer();
    servers.push(testServer.server);
    const now = new Date();
    testServer.state.jobs.push({
      id: 100,
      companyId: 10,
      title: "Platform Engineer",
      department: "Infrastructure",
      location: "Remote",
      locationType: "remote",
      type: "full_time",
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      description: null,
      requirements: null,
      responsibilities: null,
      benefits: null,
      skills: ["TypeScript"],
      experienceLevel: null,
      status: "published",
      version: 1,
      viewCount: 0,
      postedAt: now,
      closedAt: null,
      closingDate: null,
      createdAt: now,
      updatedAt: now,
    });

    const response = await fetch(`${testServer.url}/recruiter/jobs?search=TypeScript`, {
      headers: headers(testServer.token),
    });
    const responseText = await response.text();
    const body = JSON.parse(responseText) as { jobs: TestJob[]; pagination: { total: number } };

    assert.equal(response.status, 200, responseText);
    assert.equal(body.pagination.total, 1);
    assert.equal(body.jobs[0]?.title, "Platform Engineer");
    const searchColumns = getColumnNames(testServer.conditions.at(-1));
    assert.ok(searchColumns.includes("title"));
    assert.ok(searchColumns.includes("department"));
    assert.ok(searchColumns.includes("location"));
    assert.ok(searchColumns.includes("skills"));
  });

  it("creates version 1 jobs, increments only on changed updates, and rejects stale updates", async () => {
    const testServer = await createServer();
    servers.push(testServer.server);
    const createdResponse = await fetch(`${testServer.url}/recruiter/jobs`, {
      method: "POST",
      headers: headers(testServer.token),
      body: JSON.stringify({
        title: "Engineer",
        location: "Remote",
        locationType: "remote",
        type: "full_time",
        description: "Build things",
      }),
    });
    const created = await createdResponse.json() as TestJob;
    assert.equal(createdResponse.status, 201);
    assert.equal(created.version, 1);
    assert.equal(created.companyId, 10);

    const update = (expectedVersion: number, title: string) => fetch(
      `${testServer.url}/recruiter/jobs/${created.id}`,
      {
        method: "PUT",
        headers: headers(testServer.token),
        body: JSON.stringify({ expectedVersion, title }),
      },
    );
    const updatedResponse = await update(1, "Senior Engineer");
    const updated = await updatedResponse.json() as TestJob;
    assert.equal(updatedResponse.status, 200);
    assert.equal(updated.version, 2);

    const unchangedResponse = await update(2, "Senior Engineer");
    assert.equal(unchangedResponse.status, 200);
    assert.equal((await unchangedResponse.json() as TestJob).version, 2);
    assert.equal((await update(1, "Stale edit")).status, 409);
    assert.equal(testServer.state.jobs[0]?.title, "Senior Engineer");
  });

  it("keeps invalid drafts unpublished and enforces publish, close, and explicit reopen transitions", async () => {
    const testServer = await createServer();
    servers.push(testServer.server);
    const createResponse = await fetch(`${testServer.url}/recruiter/jobs`, {
      method: "POST",
      headers: headers(testServer.token),
      body: JSON.stringify({
        title: "Engineer",
        location: "Remote",
        locationType: "remote",
        type: "full_time",
        description: "",
      }),
    });
    const job = await createResponse.json() as TestJob;
    const transition = (action: string, expectedVersion: number) => fetch(
      `${testServer.url}/recruiter/jobs/${job.id}/${action}`,
      {
        method: "POST",
        headers: headers(testServer.token),
        body: JSON.stringify({ expectedVersion }),
      },
    );

    const invalidPublish = await transition("publish", 1);
    assert.equal(invalidPublish.status, 422);
    assert.equal(testServer.state.jobs[0]?.status, "draft");
    assert.equal((await invalidPublish.json() as { error: { details: { errors: unknown[] } } }).error.details.errors.length, 1);

    await fetch(`${testServer.url}/recruiter/jobs/${job.id}`, {
      method: "PUT",
      headers: headers(testServer.token),
      body: JSON.stringify({ expectedVersion: 1, description: "Build reliable systems." }),
    });
    assert.equal((await transition("publish", 2)).status, 200);
    assert.equal(testServer.state.jobs[0]?.status, "published");
    assert.equal((await transition("close", 3)).status, 200);
    assert.equal(testServer.state.jobs[0]?.status, "closed");
    assert.equal((await transition("publish", 4)).status, 409);
    assert.equal((await transition("reopen", 4)).status, 200);
    assert.equal(testServer.state.jobs[0]?.status, "published");
  });
});
