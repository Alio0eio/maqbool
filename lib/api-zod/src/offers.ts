import { z } from "zod";

export const offerStatuses = [
  "draft",
  "sent",
  "accepted",
  "declined",
  "withdrawn",
  "expired",
] as const;

export const offerEmploymentTypes = [
  "full_time",
  "part_time",
  "contract",
  "internship",
] as const;

const offerTermsFields = {
  salary: z
    .number()
    .finite()
    .nonnegative()
    .max(9999999999.99)
    .nullable()
    .optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable()
    .optional(),
  employmentType: z.enum(offerEmploymentTypes),
  proposedStartDate: z.string().date().nullable().optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  message: z.string().trim().max(5000).nullable().optional(),
};

export const createOfferSchema = z.object(offerTermsFields).strict();

export const updateDraftOfferSchema = z
  .object({
    salary: offerTermsFields.salary,
    currency: offerTermsFields.currency,
    employmentType: z.enum(offerEmploymentTypes).optional(),
    proposedStartDate: offerTermsFields.proposedStartDate,
    expiresAt: offerTermsFields.expiresAt,
    message: offerTermsFields.message,
  })
  .strict()
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    {
      message: "At least one offer term is required",
    },
  );

export const offerIdParamsSchema = z
  .object({
    offerId: z.coerce.number().int().positive(),
  })
  .strict();

export const applicationOffersParamsSchema = z
  .object({
    applicationId: z.coerce.number().int().positive(),
  })
  .strict();

export const declineOfferSchema = z
  .object({
    responseMessage: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export const offerResponseSchema = z.object({
  id: z.number().int().positive(),
  applicationId: z.number().int().positive(),
  status: z.enum(offerStatuses),
  salary: z.string().nullable(),
  currency: z.string().nullable(),
  employmentType: z.enum(offerEmploymentTypes),
  proposedStartDate: z.string().nullable(),
  expiresAt: z.string().datetime().nullable(),
  message: z.string().nullable(),
  createdByUserId: z.number().int().positive().optional(),
  previousApplicationStatus: z.string().nullable(),
  sentAt: z.string().datetime().nullable(),
  respondedAt: z.string().datetime().nullable(),
  candidateResponseMessage: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export const offerListResponseSchema = z.array(offerResponseSchema);

export type CreateOfferInput = z.infer<typeof createOfferSchema>;
export type UpdateDraftOfferInput = z.infer<typeof updateDraftOfferSchema>;
export type OfferResponse = z.infer<typeof offerResponseSchema>;
