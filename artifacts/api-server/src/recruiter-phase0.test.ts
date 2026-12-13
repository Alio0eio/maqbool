import assert from "node:assert/strict";
import test from "node:test";

import {
  recruiterCandidateListQuerySchema,
  recruiterCandidateParamsSchema,
  recruiterContextSchema,
  recruiterApiErrorSchema,
  recruiterApplicationComparisonSchema,
  recruiterApplicationListQuerySchema,
  recruiterBulkApplicationStatusSchema,
  recruiterActiveCompanySchema,
  recruiterInvitationCreateSchema,
  recruiterTeamMemberUpdateSchema,
} from "@workspace/api-zod/recruiter";

test("recruiter context contract requires a recruiter and active company state", () => {
  const result = recruiterContextSchema.parse({
    user: {
      id: 1,
      name: "Recruiter One",
      email: "recruiter@example.com",
      role: "recruiter",
    },
    activeCompany: null,
    memberships: [],
  });

  assert.equal(result.activeCompany, null);
});

test("recruiter context contract preserves the user's global role", () => {
  const result = recruiterContextSchema.safeParse({
    user: {
      id: 1,
      name: "Candidate One",
      email: "candidate@example.com",
      role: "candidate",
    },
    activeCompany: null,
    memberships: [],
  });

  assert.equal(result.success, true);
});

test("recruiter candidate params reject zero and malformed IDs", () => {
  assert.equal(recruiterCandidateParamsSchema.safeParse({ candidateId: 0 }).success, false);
  assert.equal(recruiterCandidateParamsSchema.safeParse({ candidateId: "bad" }).success, false);
  assert.equal(
    recruiterCandidateParamsSchema.parse({ candidateId: "42" }).candidateId,
    42,
  );
});

test("recruiter candidate list query uses approved defaults and allowlists", () => {
  const result = recruiterCandidateListQuerySchema.parse({
    stage: "interview",
  });

  test("recruiter application queries expose bounded filtering, sorting, and pagination", () => {
    const result = recruiterApplicationListQuerySchema.parse({
      page: "2",
      limit: "25",
      status: "shortlisted",
      search: "  engineer ",
      sortBy: "name",
      sortOrder: "asc",
    });

    assert.deepEqual(result, {
      page: 2,
      limit: 25,
      status: "shortlisted",
      search: "engineer",
      sortBy: "name",
      sortOrder: "asc",
    });
    assert.equal(recruiterApplicationListQuerySchema.safeParse({ sortBy: "email" }).success, false);
    assert.equal(recruiterApplicationListQuerySchema.safeParse({ limit: 101 }).success, false);
  });

  test("bulk updates are bounded and comparisons require distinct application IDs", () => {
    assert.equal(
      recruiterBulkApplicationStatusSchema.safeParse({
        applicationIds: Array.from({ length: 101 }, (_, index) => index + 1),
        status: "reviewing",
      }).success,
      false,
    );
    assert.equal(
      recruiterApplicationComparisonSchema.safeParse({ applicationIds: [1, 2] }).success,
      true,
    );
    assert.equal(
      recruiterApplicationComparisonSchema.safeParse({ applicationIds: [1, 1] }).success,
      false,
    );
  });

  assert.equal(result.page, 1);
  assert.equal(result.limit, 20);
  assert.equal(result.stage, "interview");
  assert.equal(
    recruiterCandidateListQuerySchema.safeParse({ stage: "hired_external" }).success,
    false,
  );
});

test("recruiter API error contract has a stable envelope", () => {
  const result = recruiterApiErrorSchema.parse({
    error: {
      code: "APPLICATION_STALE",
      message: "The application changed before this update.",
    },
  });

  assert.equal(result.error.code, "APPLICATION_STALE");
});

test("recruiter active company selection requires a positive company ID", () => {
  assert.equal(recruiterActiveCompanySchema.parse({ companyId: "42" }).companyId, 42);
  assert.equal(recruiterActiveCompanySchema.safeParse({ companyId: 0 }).success, false);
});

test("recruiter invitations use normalized roles and reject unknown fields", () => {
  assert.equal(
    recruiterInvitationCreateSchema.parse({
      email: " recruiter@example.com ",
      role: "hiring_manager",
    }).email,
    "recruiter@example.com",
  );
  assert.equal(
    recruiterInvitationCreateSchema.safeParse({
      email: "recruiter@example.com",
      role: "owner",
    }).success,
    false,
  );
  assert.equal(recruiterInvitationCreateSchema.safeParse({
    email: "recruiter@example.com",
    role: "recruiter",
    companyId: 99,
  }).success,
  false,
  );
});

test("team role updates are constrained", () => {
  assert.equal(recruiterTeamMemberUpdateSchema.parse({ role: "admin" }).role, "admin");
  assert.equal(recruiterTeamMemberUpdateSchema.safeParse({}).success, false);
  assert.equal(recruiterTeamMemberUpdateSchema.safeParse({ role: "superadmin" }).success, false);
});
