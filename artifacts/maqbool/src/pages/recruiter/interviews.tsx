import { Link } from "wouter";
import { CalendarClock } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@workspace/design-system/button";

export default function RecruiterInterviews() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Interviews"
        description="Review upcoming and completed candidate interviews."
      />
      <EmptyState
        icon={CalendarClock}
        title="Interview records are not available yet"
        description="The backend does not currently provide authorized interview listing or scheduling endpoints. No sample interview data is shown."
        action={
          <Link href="/recruiter/jobs">
            <Button>View jobs</Button>
          </Link>
        }
      />
    </div>
  );
}
