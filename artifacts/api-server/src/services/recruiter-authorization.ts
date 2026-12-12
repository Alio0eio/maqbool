import type {
  RecruiterCapability,
  RecruiterTenantRole,
} from "@workspace/api-zod/recruiter";

type HttpError = Error & { statusCode: number; code: string };

export const roleCapabilities: Record<RecruiterTenantRole, RecruiterCapability[]> = {
  owner: ["company.read", "company.update", "team.manage", "billing.manage", "jobs.manage", "applications.view", "applications.manage", "interviews.manage", "offers.manage", "messages.manage", "reports.view"],
  admin: ["company.read", "company.update", "team.manage", "billing.manage", "jobs.manage", "applications.view", "applications.manage", "interviews.manage", "offers.manage", "messages.manage", "reports.view"],
  recruiter: ["company.read", "jobs.manage", "applications.view", "applications.manage", "interviews.manage", "offers.manage", "messages.manage", "reports.view"],
  hiring_manager: ["company.read", "jobs.manage", "applications.view", "applications.manage", "interviews.manage", "messages.manage"],
  billing_admin: ["company.read", "billing.manage"],
};

export function requireCapability(
  role: RecruiterTenantRole,
  capability: RecruiterCapability,
): void {
  if (!roleCapabilities[role].includes(capability)) {
    const error = new Error("You do not have permission to perform this action") as HttpError;
    error.statusCode = 403;
    error.code = "FORBIDDEN";
    throw error;
  }
}
