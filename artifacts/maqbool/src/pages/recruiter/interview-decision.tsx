import { Link } from "wouter";
import { CalendarClock } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@workspace/design-system/button";

export default function InterviewDecision() {
  return (
    <div className="space-y-6">
      <PageHeader title="Interview Decision" />
      <EmptyState
        icon={CalendarClock}
        title="Interview decisions are not available yet"
        description="The backend does not currently persist interview feedback or final decisions. No sample candidate data or simulated decision is shown."
        action={
          <Link href="/recruiter/interviews">
            <Button variant="outline">Back to interviews</Button>
          </Link>
        }
      />
    </div>
  );
}
