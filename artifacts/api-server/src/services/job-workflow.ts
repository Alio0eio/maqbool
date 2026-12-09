import type { JobScreeningQuestion } from "@workspace/db";

export type JobPublicationError = {
  field: string;
  message: string;
};

type PublishableJob = {
  title: string;
  description: string | null;
  companyId: number;
  type: string;
  locationType: string;
  location: string;
};

const choiceTypes = new Set(["single_choice", "multiple_choice"]);
const questionTypes = new Set(["text", "yes_no", "single_choice", "multiple_choice", "number"]);

export function validateJobForPublication(
  job: PublishableJob,
  companyExists: boolean,
  questions: readonly Pick<JobScreeningQuestion, "question" | "type" | "options" | "required" | "displayOrder">[],
): JobPublicationError[] {
  const errors: JobPublicationError[] = [];
  if (!job.title.trim()) errors.push({ field: "title", message: "Job title is required." });
  if (!job.description?.trim()) {
    errors.push({ field: "description", message: "Job description is required." });
  }
  if (!Number.isSafeInteger(job.companyId) || !companyExists) {
    errors.push({ field: "companyId", message: "A valid company association is required." });
  }
  if (!job.type) errors.push({ field: "type", message: "Employment type is required." });
  if (!job.locationType) errors.push({ field: "locationType", message: "Workplace type is required." });
  if (
    (job.locationType === "onsite" || job.locationType === "hybrid") &&
    !job.location.trim()
  ) {
    errors.push({ field: "location", message: "Location is required for onsite and hybrid jobs." });
  }

  const orders = new Set<number>();
  questions.forEach((question, index) => {
    const field = `screeningQuestions.${index}`;
    if (!question.question.trim()) {
      errors.push({ field: `${field}.question`, message: "Question text is required." });
    }
    if (!questionTypes.has(question.type)) {
      errors.push({ field: `${field}.type`, message: "Question type is invalid." });
    }
    if (!Number.isSafeInteger(question.displayOrder) || question.displayOrder < 0 || orders.has(question.displayOrder)) {
      errors.push({ field: `${field}.order`, message: "Question order must be a unique non-negative integer." });
    }
    orders.add(question.displayOrder);

    const options = Array.isArray(question.options) ? question.options : [];
    if (choiceTypes.has(question.type)) {
      if (options.length < 2 || options.some((option) => typeof option !== "string" || !option.trim())) {
        errors.push({ field: `${field}.options`, message: "Choice questions require at least two non-empty options." });
      } else if (new Set(options.map((option) => option.trim().toLowerCase())).size !== options.length) {
        errors.push({ field: `${field}.options`, message: "Choice question options must be unique." });
      }
    } else if (options.length > 0) {
      errors.push({ field: `${field}.options`, message: "This question type does not accept answer options." });
    }
  });

  return errors;
}

export type JobTransitionAction = "publish" | "unpublish" | "close" | "reopen";
export type JobStatus = "draft" | "published" | "closed" | "paused";

const allowedTransitions: Record<JobTransitionAction, { from: JobStatus; to: JobStatus }> = {
  publish: { from: "draft", to: "published" },
  unpublish: { from: "published", to: "draft" },
  close: { from: "published", to: "closed" },
  reopen: { from: "closed", to: "published" },
};

export function getJobTransition(
  currentStatus: JobStatus,
  action: JobTransitionAction,
): JobStatus | null {
  const transition = allowedTransitions[action];
  return currentStatus === transition.from ? transition.to : null;
}
