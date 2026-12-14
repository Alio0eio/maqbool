import { Link } from "wouter";
import { ListChecks } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@workspace/design-system/button";

export default function InterviewQuestions() {
  return (
    <div className="space-y-6">
      <PageHeader title="Interview Questions" />
      <EmptyState
        icon={ListChecks}
        title="Interview question sets are not available yet"
        description="The backend does not currently persist interview question sets. No fixture questions are shown as saved company data."
        action={
          <Link href="/recruiter/interviews">
            <Button variant="outline">Back to interviews</Button>
          </Link>
        }
      />
    </div>
  );
}
