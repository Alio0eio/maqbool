import { Link } from "wouter";
import { CalendarClock } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@workspace/design-system/button";

export default function InterviewFeedback() {
  return (
    <div className="space-y-6">
      <PageHeader title="Interview Feedback" />
      <EmptyState
        icon={CalendarClock}
        title="Interview feedback is not available yet"
        description="The backend does not currently store interview responses or feedback. No sample candidate or interview records are shown."
        action={
          <Link href="/recruiter/interviews">
            <Button variant="outline">Back to interviews</Button>
          </Link>
        }
      />
    </div>
  );
}
