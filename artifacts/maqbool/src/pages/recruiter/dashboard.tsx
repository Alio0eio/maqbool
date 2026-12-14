import { useQuery } from "@tanstack/react-query";
import { ApiError, type Job } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/design-system/card";
import { Button } from "@workspace/design-system/button";
import { JobCard } from "@/components/shared/job-card";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StaggerGroup, StaggerItem } from "@/components/shared/stagger";
import {
  Briefcase,
  Users,
  Clock,
  Calendar,
  FileText,
  Plus,
  ArrowRight,
} from "lucide-react";
import { Link } from "wouter";
import { FunnelBars } from "@/components/shared/funnel-bars";
import { useAuth } from "@/lib/auth";
import { greeting } from "@/lib/greeting";
import { getRecruiterJobs, useRecruiterContext, useRecruiterDashboard } from "@/lib/recruiter-api";

export default function RecruiterDashboard() {
  const { user } = useAuth();
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const statsQuery = useRecruiterDashboard();
  const jobsQuery = useQuery({
    queryKey: ["recruiter-jobs", context.data?.user.id, companyId, { page: 1, limit: 2, status: "published" }],
    queryFn: ({ signal }) => getRecruiterJobs({ page: 1, limit: 2, status: "published" }, signal),
    enabled: companyId !== undefined,
  });

  if (statsQuery.isPending || jobsQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading dashboard…</p>;
  }
  if (statsQuery.isError || jobsQuery.isError) {
    const error = statsQuery.error ?? jobsQuery.error;
    const message = error instanceof ApiError || error instanceof Error ? error.message : "Please try again.";
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">We couldn’t load dashboard data. {message}</p>
        <Button
          variant="outline"
          onClick={() => {
            void statsQuery.refetch();
            void jobsQuery.refetch();
          }}
        >
          Retry
        </Button>
      </div>
    );
  }
  if (!statsQuery.data || !jobsQuery.data) return null;

  const stats = statsQuery.data;
  const recentJobs: Job[] = jobsQuery.data.jobs.map((job) => ({
    id: job.id,
    title: job.title,
    company: context.data?.memberships.find((membership) => membership.companyId === job.companyId)?.companyName
      ?? context.data?.activeCompany?.name
      ?? "",
    companyId: job.companyId,
    location: job.location,
    locationType: job.locationType,
    type: job.type,
    salaryMin: job.salaryMin,
    salaryMax: job.salaryMax,
    salaryCurrency: job.salaryCurrency,
    description: job.description,
    requirements: job.requirements,
    responsibilities: job.responsibilities,
    benefits: job.benefits,
    skills: job.skills,
    status: job.status,
    viewCount: job.viewCount,
    postedAt: job.postedAt,
    closingDate: job.closingDate,
    createdAt: job.createdAt,
    department: job.department,
    experienceLevel: job.experienceLevel,
  }));
  const pipelineStages = Object.entries(stats.pipelineByStage).map(([stage, count]) => [
    stage.charAt(0).toUpperCase() + stage.slice(1),
    count,
  ] as [string, number]);

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PageHeader
        title={greeting(user?.name)}
        eyebrow={`${stats.activeJobs} active jobs · ${stats.pendingReviews} awaiting review`}
        description="Here's what's happening with your hiring pipeline today."
        actions={
          <Link href="/recruiter/jobs/new/basic">
            <Button>
              <Plus className="w-4 h-4 mr-2" />
              Create Job
            </Button>
          </Link>
        }
      />

      <StaggerGroup className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StaggerItem>
          <StatCard label="Active Jobs" value={stats.activeJobs} icon={Briefcase} />
        </StaggerItem>
        <StaggerItem>
          <StatCard label="Total Candidates" value={stats.totalCandidates} icon={Users} />
        </StaggerItem>
        <StaggerItem>
          <StatCard label="Total Applications" value={stats.totalApplications} icon={FileText} href="/recruiter/pipeline" />
        </StaggerItem>
        <StaggerItem>
          <StatCard label="Pending Reviews" value={stats.pendingReviews} icon={Clock} helperText="Needs attention" href="/recruiter/candidates" />
        </StaggerItem>
        <StaggerItem>
          <StatCard label="Interviews" value={stats.scheduledInterviews} icon={Calendar} helperText="Upcoming" href="/recruiter/interviews" />
        </StaggerItem>
      </StaggerGroup>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-8">
          <section>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[15px] font-semibold text-foreground tracking-[-0.01em]">Top Active Jobs</h2>
              <Link href="/recruiter/jobs">
                <Button variant="ghost" size="sm" className="text-primary hover:text-primary">
                  View All <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </Button>
              </Link>
            </div>
            {recentJobs.length > 0 ? (
              <StaggerGroup className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {recentJobs.map((job) => (
                  <StaggerItem key={job.id}>
                    <JobCard job={job} variant="recruiter" />
                  </StaggerItem>
                ))}
              </StaggerGroup>
            ) : (
              <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">No active jobs yet.</p>
            )}
          </section>

          <section>
            <Card className="overflow-hidden">
              <CardHeader className="py-4 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-[15px]">Pipeline Health</CardTitle>
                <Link href="/recruiter/pipeline" className="text-[12.5px] font-medium text-primary hover:underline">
                  Open pipeline
                </Link>
              </CardHeader>
              <CardContent className="pt-0 pb-5 space-y-1.5">
                <FunnelBars stages={pipelineStages} />
              </CardContent>
            </Card>
          </section>
        </div>

        <Card className="h-full">
          <CardHeader className="py-4 flex flex-row items-center justify-between">
            <CardTitle className="text-[15px]">Recent Activity</CardTitle>
          </CardHeader>
          <CardContent className="p-4 border-t border-border/60">
            <p className="text-sm text-muted-foreground">
              Activity history isn’t available yet.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
