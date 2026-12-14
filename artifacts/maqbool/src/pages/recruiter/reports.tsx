import { ApiError } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/design-system/card";
import { Button } from "@workspace/design-system/button";
import { PageHeader } from "@/components/shared/page-header";
import { FunnelBars } from "@/components/shared/funnel-bars";
import { StatCard } from "@/components/shared/stat-card";
import { ChartBar, TrendingUp, Users, Briefcase, FileText } from "lucide-react";
import { useRecruiterDashboard } from "@/lib/recruiter-api";

export default function RecruiterReports() {
  const statsQuery = useRecruiterDashboard();

  if (statsQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading reports…</p>;
  }
  if (statsQuery.isError) {
    const message = statsQuery.error instanceof ApiError || statsQuery.error instanceof Error
      ? statsQuery.error.message
      : "Please try again.";
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">We couldn’t load report data. {message}</p>
        <Button variant="outline" onClick={() => void statsQuery.refetch()}>Retry</Button>
      </div>
    );
  }
  const stats = statsQuery.data;
  if (!stats) return null;
  const totalPipeline = Object.values(stats.pipelineByStage).reduce((sum, value) => sum + value, 0);
  const stages = Object.entries(stats.pipelineByStage).map(([stage, count]) => [
    stage.charAt(0).toUpperCase() + stage.slice(1),
    count,
  ] as [string, number]);

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PageHeader
        title="Reports"
        eyebrow={`${totalPipeline} applications in pipeline`}
        description="Review hiring performance and pipeline health."
        actions={<Button disabled title="Report exports are not yet supported by the backend.">Export report</Button>}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <StatCard label="Active Jobs" value={stats.activeJobs} icon={Briefcase} />
        <StatCard label="Total Applications" value={stats.totalApplications} icon={FileText} href="/recruiter/pipeline" />
        <StatCard label="Candidates" value={stats.totalCandidates} icon={Users} href="/recruiter/candidates" />
        <StatCard label="Pending Reviews" value={stats.pendingReviews} icon={TrendingUp} helperText="Needs attention" href="/recruiter/candidates" />
        <StatCard label="Open Offers" value={stats.openOffers} icon={ChartBar} helperText="Applications at offer stage" href="/recruiter/offers" />
      </div>

      <Card>
        <CardHeader className="py-4">
          <CardTitle className="text-[15px]">Hiring funnel</CardTitle>
          <p className="text-[12.5px] text-muted-foreground mt-0.5">Counts reflect the full authorized application dataset.</p>
        </CardHeader>
        <CardContent className="pt-0 pb-5">
          <FunnelBars stages={stages} showConversion />
        </CardContent>
      </Card>
      <p className="text-sm text-muted-foreground">
        Time-to-hire and interview completion analytics are unavailable until their reporting data is implemented.
      </p>
    </div>
  );
}
