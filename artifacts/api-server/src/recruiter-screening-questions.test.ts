import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import { afterEach, describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.PORT ??= "5000";
process.env.JWT_SECRET ??= "test-secret";
process.env.NODE_ENV ??= "test";

const { default: express } = await import("express");
const { default: cookieParser } = await import("cookie-parser");
const { companies, companyMembers, jobScreeningQuestions, jobs } = await import("@workspace/db");
const { generateAccessToken } = await import("./lib/auth");
const { createRecruiterRouter } = await import("./routes/recruiter");
const { errorHandler } = await import("./middlewares/error");

type TestQuestion = {
  id: number;
  jobId: number;
  question: string;
  type: "text" | "single_choice" | "multiple_choice" | "yes_no" | "number";
  options: string[];
  required: boolean;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
};

type TestState = {
  companies: Array<{ id: number; name: string }>;
  memberships: Array<{
    id: number;
    companyId: number;
    userId: number;
    role: "owner" | "admin" | "recruiter" | "hiring_manager" | "billing_admin";
    status: "active" | "invited" | "inactive";
  }>;
  jobs: Array<{ id: number; companyId: number }>;
  questions: TestQuestion[];
  nextQuestionId: number;
  failQuestionInsertAt?: number;
};

type FakeDatabase = {
  select: (selection?: Record<string, unknown>) => unknown;
  insert: (table: unknown) => unknown;
  update: (table: unknown) => unknown;
  delete: (table: unknown) => unknown;
  transaction: <T>(callback: (transaction: never) => Promise<T>) => Promise<T>;
};

function conditionParameters(condition: unknown): { values: number[]; arrays: number[][] } {
  if (!condition || typeof condition !== "object") return { values: [], arrays: [] };
  if (Array.isArray(condition)) {
    const numbers = condition.flatMap((item) => {
      if (typeof item === "number") return [item];
      return conditionParameters(item).values;
    });
    return {
      values: [],
      arrays: numbers.length === 0 ? [] : [numbers],
    };
  }
  if ("value" in condition) {
    const value = condition.value;
    if (typeof value === "number") return { values: [value], arrays: [] };
    if (Array.isArray(value)) {
      const numbers = value.filter((item): item is number => typeof item === "number");
      return { values: [], arrays: numbers.length === 0 ? [] : [numbers] };
    }
  }
  const queryChunks = "queryChunks" in condition
    ? (condition.queryChunks as unknown[])
    : [];
  return queryChunks.reduce<{ values: number[]; arrays: number[][] }>((result, chunk) => {
    const nested = conditionParameters(chunk);
    result.values.push(...nested.values);
    result.arrays.push(...nested.arrays);
    return result;
  }, { values: [], arrays: [] });
}

function createFakeDatabase(state: TestState): FakeDatabase {
  function select(selection?: Record<string, unknown>) {
    let table: unknown;
    let condition: unknown;
    let order: unknown[] = [];
    const resolve = () => {
      const { values: parameters } = conditionParameters(condition);
      if (table === companyMembers) {
        return state.memberships
          .filter((member) => member.userId === parameters[0])
          .map((member) => ({
            membershipId: member.id,
            companyId: member.companyId,
            companyName: state.companies.find((company) => company.id === member.companyId)?.name,
            role: member.role,
            status: member.status,
          }));
      }
      if (table === jobs) {
        const job = state.jobs.find(
          (item) => parameters.includes(item.id) && parameters.includes(item.companyId),
        );
        return job ? [{ id: job.id }] : [];
      }
      if (table === jobScreeningQuestions) {
        const rows = state.questions.filter((question) => parameters.includes(question.jobId));
        if (order.length > 0) rows.sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);
        return rows;
      }
      return [];
    };
    const builder = {
      from(value: unknown) {
        table = value;
        return builder;
      },
      innerJoin() {
        return builder;
      },
      where(value: unknown) {
        condition = value;
        return builder;
      },
      orderBy(...values: unknown[]) {
        order = values;
        return builder;
      },
      limit: async (count: number) => resolve().slice(0, count),
      then: (
        onFulfilled: (value: unknown[]) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => Promise.resolve(resolve()).then(onFulfilled, onRejected),
    };
    return builder;
  }

  function insert(table: unknown) {
    let rows: Record<string, unknown>[] = [];
    const execute = () => {
      const inserted: TestQuestion[] = [];
      for (const values of rows) {
        if (
          table === jobScreeningQuestions &&
          state.failQuestionInsertAt !== undefined &&
          inserted.length + 1 === state.failQuestionInsertAt
        ) {
          throw new Error("Injected insert failure");
        }
        if (table === jobScreeningQuestions) {
          const now = new Date();
          const question: TestQuestion = {
            id: state.nextQuestionId++,
            jobId: Number(values.jobId),
            question: String(values.question),
            type: values.type as TestQuestion["type"],
            options: Array.isArray(values.options) ? values.options as string[] : [],
            required: Boolean(values.required),
            displayOrder: Number(values.displayOrder),
            createdAt: values.createdAt instanceof Date ? values.createdAt : now,
            updatedAt: values.updatedAt instanceof Date ? values.updatedAt : now,
          };
          state.questions.push(question);
          inserted.push(question);
        }
      }
      return inserted;
    };
    const builder = {
      values(values: Record<string, unknown> | Record<string, unknown>[]) {
        rows = Array.isArray(values) ? values : [values];
        return builder;
      },
      returning: async () => execute(),
      then: (onFulfilled: (value: TestQuestion[]) => unknown, onRejected?: (reason: unknown) => unknown) =>
        Promise.resolve().then(execute).then(onFulfilled, onRejected),
    };
    return builder;
  }

  function update(table: unknown) {
    let values: Record<string, unknown> = {};
    let condition: unknown;
    const execute = () => {
      const { values: parameters } = conditionParameters(condition);
      for (const question of state.questions) {
        if (
          table === jobScreeningQuestions &&
          parameters.includes(question.id) &&
          parameters.includes(question.jobId)
        ) {
          Object.assign(question, values);
        }
      }
      return [];
    };
    const builder = {
      set(nextValues: Record<string, unknown>) {
        values = nextValues;
        return builder;
      },
      where(nextCondition: unknown) {
        condition = nextCondition;
        return builder;
      },
      returning: async () => execute(),
      then: (onFulfilled: (value: unknown[]) => unknown, onRejected?: (reason: unknown) => unknown) =>
        Promise.resolve().then(execute).then(onFulfilled, onRejected),
    };
    return builder;
  }

  function deleteRows(table: unknown) {
    let condition: unknown;
    const execute = () => {
      const { values: parameters, arrays } = conditionParameters(condition);
      if (table !== jobScreeningQuestions) return [];
      const deleted = state.questions.filter(
        (question) => arrays.length > 0
          ? parameters.includes(question.jobId) && arrays.every((array) => !array.includes(question.id))
          : parameters.includes(question.id) && parameters.includes(question.jobId),
      );
      state.questions = state.questions.filter((question) => !deleted.includes(question));
      return deleted.map(({ id }) => ({ id }));
    };
    const builder = {
      where(value: unknown) {
        condition = value;
        return builder;
      },
      returning: async () => execute(),
      then: (onFulfilled: (value: unknown[]) => unknown, onRejected?: (reason: unknown) => unknown) =>
        Promise.resolve().then(execute).then(onFulfilled, onRejected),
    };
    return builder;
  }

  const database: FakeDatabase = {
    select,
    insert,
    update,
    delete: deleteRows,
    transaction: async <T>(callback: (transaction: never) => Promise<T>) => {
      const draft = structuredClone(state);
      const result = await callback(createFakeDatabase(draft) as never);
      Object.assign(state, draft);
      return result;
    },
  };
  return database;
}

function createState(
  role: TestState["memberships"][number]["role"] = "recruiter",
): TestState {
  return {
    companies: [{ id: 10, name: "Company A" }, { id: 20, name: "Company B" }],
    memberships: [{ id: 1, companyId: 10, userId: 1, role, status: "active" }],
    jobs: [{ id: 100, companyId: 10 }, { id: 200, companyId: 20 }],
    questions: [],
    nextQuestionId: 1,
  };
}

async function createTestServer(state: TestState) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(createRecruiterRouter(createFakeDatabase(state) as never));
  app.use(errorHandler);
  const server = http.createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    server,
    url: `http://127.0.0.1:${address.port}`,
    token: generateAccessToken(1, { role: "recruiter" }),
  };
}

const servers: http.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

const questionSet = {
  questions: [
    { question: "Why this role?", type: "text", required: true, order: 0 },
    {
      question: "Which language?",
      type: "single_choice",
      options: ["TypeScript", "Python"],
      required: false,
      order: 1,
    },
    {
      question: "Which tools?",
      type: "multiple_choice",
      options: ["Git", "Docker"],
      required: false,
      order: 2,
    },
    { question: "Years of experience?", type: "number", required: false, order: 3 },
    { question: "Can work onsite?", type: "yes_no", required: true, order: 4 },
  ],
};

describe("recruiter screening question persistence", () => {
  it("creates and retrieves an ordered question set", async () => {
    const state = createState();
    const testServer = await createTestServer(state);
    servers.push(testServer.server);

    const createdResponse = await fetch(`${testServer.url}/jobs/100/screening-questions`, {
      method: "POST",
      headers: { authorization: `Bearer ${testServer.token}`, "content-type": "application/json" },
      body: JSON.stringify(questionSet),
    });
    const created = await createdResponse.json() as Array<{ id: number; order: number; options: string[] }>;

    assert.equal(createdResponse.status, 201);
    assert.equal(created.length, 5);
    assert.deepEqual(created.map((question) => question.order), [0, 1, 2, 3, 4]);
    assert.deepEqual(created[0].options, []);

    const retrievedResponse = await fetch(`${testServer.url}/jobs/100/screening-questions`, {
      headers: { authorization: `Bearer ${testServer.token}` },
    });
    const retrieved = await retrievedResponse.json() as typeof created;
    assert.equal(retrievedResponse.status, 200);
    assert.deepEqual(retrieved.map(({ id }) => id), created.map(({ id }) => id));
  });

  it("updates the submitted questions, removes omitted questions, and deletes a question", async () => {
    const state = createState();
    state.questions = [
      {
        id: 1,
        jobId: 100,
        question: "Old question",
        type: "text",
        options: [],
        required: false,
        displayOrder: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 2,
        jobId: 100,
        question: "Remove me",
        type: "text",
        options: [],
        required: false,
        displayOrder: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    state.nextQuestionId = 3;
    const testServer = await createTestServer(state);
    servers.push(testServer.server);

    const updateResponse = await fetch(`${testServer.url}/jobs/100/screening-questions`, {
      method: "PUT",
      headers: { authorization: `Bearer ${testServer.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        questions: [{
          id: 1,
          question: "Updated question",
          type: "text",
          required: true,
          order: 0,
        }, {
          question: "New yes/no question",
          type: "yes_no",
          required: false,
          order: 1,
        }],
      }),
    });
    const updated = await updateResponse.json() as Array<{ id: number; question: string }>;
    assert.equal(updateResponse.status, 200);
    assert.deepEqual(updated.map(({ question }) => question), ["Updated question", "New yes/no question"]);
    assert.equal(updated[0].id, 1);
    assert.equal(state.questions.some(({ id }) => id === 2), false);

    const deleteResponse = await fetch(`${testServer.url}/jobs/100/screening-questions/${updated[1].id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${testServer.token}` },
    });
    assert.equal(deleteResponse.status, 204);
    assert.deepEqual(state.questions.map(({ id }) => id), [1]);
  });

  it("rejects invalid choice configurations and duplicate order values", async () => {
    const testServer = await createTestServer(createState());
    servers.push(testServer.server);
    const invalidPayloads = [
      { questions: [{ question: " ", type: "text", required: true, order: 0 }] },
      { questions: [{ question: "Choose", type: "single_choice", required: true, order: 0 }] },
      { questions: [{ question: "Choose", type: "multiple_choice", options: ["Only one"], required: true, order: 0 }] },
      { questions: [{ question: "Text", type: "text", options: ["Not allowed"], required: true, order: 0 }] },
      { questions: [{ question: "Unknown", type: "other", required: true, order: 0 }] },
      { questions: [
        { question: "One", type: "text", required: true, order: 0 },
        { question: "Two", type: "text", required: false, order: 0 },
      ] },
    ];

    for (const payload of invalidPayloads) {
      const response = await fetch(`${testServer.url}/jobs/100/screening-questions`, {
        method: "POST",
        headers: { authorization: `Bearer ${testServer.token}`, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      assert.equal(response.status, 400);
    }
  });

  it("does not partially persist a failed bulk create", async () => {
    const state = createState();
    state.failQuestionInsertAt = 2;
    const testServer = await createTestServer(state);
    servers.push(testServer.server);

    const response = await fetch(`${testServer.url}/jobs/100/screening-questions`, {
      method: "POST",
      headers: { authorization: `Bearer ${testServer.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        questions: questionSet.questions.slice(0, 2),
      }),
    });

    assert.equal(response.status, 500);
    assert.deepEqual(state.questions, []);
  });

  it("rolls back replacement when a question insert fails", async () => {
    const state = createState();
    const original: TestQuestion = {
      id: 5,
      jobId: 100,
      question: "Keep on failure",
      type: "text",
      options: [],
      required: true,
      displayOrder: 0,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    };
    state.questions = [original];
    state.nextQuestionId = 6;
    state.failQuestionInsertAt = 1;
    const testServer = await createTestServer(state);
    servers.push(testServer.server);

    const response = await fetch(`${testServer.url}/jobs/100/screening-questions`, {
      method: "PUT",
      headers: { authorization: `Bearer ${testServer.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        questions: [{
          question: "Replacement",
          type: "yes_no",
          required: false,
          order: 0,
        }],
      }),
    });

    assert.equal(response.status, 500);
    assert.deepEqual(state.questions, [original]);
  });

  it("requires authentication and prevents unauthorized or cross-company access", async () => {
    const state = createState();
    const testServer = await createTestServer(state);
    servers.push(testServer.server);

    assert.equal(
      (await fetch(`${testServer.url}/jobs/100/screening-questions`)).status,
      401,
    );
    assert.equal(
      (await fetch(`${testServer.url}/jobs/200/screening-questions`, {
        headers: { authorization: `Bearer ${testServer.token}` },
      })).status,
      404,
    );

    const billingState = createState("billing_admin");
    const billingServer = await createTestServer(billingState);
    servers.push(billingServer.server);
    assert.equal(
      (await fetch(`${billingServer.url}/jobs/100/screening-questions`, {
        headers: { authorization: `Bearer ${billingServer.token}` },
      })).status,
      403,
    );
  });
});
