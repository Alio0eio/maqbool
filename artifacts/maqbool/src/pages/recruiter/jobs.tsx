import React, { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ApiError, type Job } from "@workspace/api-client-react";
import { getRecruiterJobs, useRecruiterContext } from "@/lib/recruiter-api";
import { JobCard } from "@/components/shared/job-card";
import { EmptyState } from "@/components/shared/empty-state";
import { StaggerGroup, StaggerItem } from "@/components/shared/stagger";
import { PageHeader } from "@/components/shared/page-header";
import { SummaryStrip } from "@/components/shared/summary-strip";
import { Button } from "@workspace/design-system/button";
import { Input } from "@workspace/design-system/input";
import { Badge } from "@workspace/design-system/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/design-system/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/design-system/dropdown-menu";
import { Search, Plus, Filter, Briefcase } from "lucide-react";

export default function RecruiterJobs() {
  const recruiterContext = useRecruiterContext();
  const companyId = recruiterContext.data?.activeCompany?.id;
  const [page, setPage] = useState(1);
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeTab, setActiveTab] = useState("all");
  const pageSize = 20;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchTerm.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);
  useEffect(() => setPage(1), [activeTab, debouncedSearch]);

  const jobsQuery = useQuery({
    queryKey: ["recruiter-jobs", recruiterContext.data?.user.id, companyId, {
      page, limit: pageSize, status: activeTab, search: debouncedSearch,
    }],
    queryFn: ({ signal }) => getRecruiterJobs({
      page,
      limit: pageSize,
      status: activeTab === "all" ? undefined : activeTab as "draft" | "published" | "closed" | "paused",
      search: debouncedSearch || undefined,
    }, signal),
    enabled: companyId !== undefined,
    placeholderData: (previous) => previous,
  });
  const [locationTypeFilters, setLocationTypeFilters] = useState<string[]>([]);
  const jobs = jobsQuery.data?.jobs ?? [];
  const companyName = recruiterContext.data?.activeCompany?.name ?? "";
  const total = jobsQuery.data?.pagination.total ?? 0;
  const totalPages = jobsQuery.data?.pagination.totalPages ?? 0;

  const locationTypes = useMemo(
    () => Array.from(new Set(jobs.map((job) => job.locationType))),
    [jobs]
  );

  const filteredJobs = jobs.filter(job => {
    const matchesLocationType =
      locationTypeFilters.length === 0 || (job.locationType && locationTypeFilters.includes(job.locationType));
    return matchesLocationType;
  });

  function toJobCardData(job: NonNullable<typeof jobsQuery.data>["jobs"][number]): Job {
    return {
      id: job.id,
      title: job.title,
      company: companyName,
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
    };
  }

  const clearFilters = () => {
    setLocationTypeFilters([]);
  };

  if (jobsQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading jobs…</p>;
  }

  if (jobsQuery.isError) {
    const message = jobsQuery.error instanceof ApiError || jobsQuery.error instanceof Error
      ? jobsQuery.error.message
      : "Please try again.";
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">We couldn’t load recruiter jobs. {message}</p>
        <Button variant="outline" onClick={() => void jobsQuery.refetch()}>Retry</Button>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PageHeader
        title="Jobs"
        eyebrow={`${total} job${total === 1 ? "" : "s"}`}
        description="Manage your active listings and drafts."
        actions={
          <Link href="/recruiter/jobs/new/basic">
            <Button>
              <Plus className="w-4 h-4 mr-2" />
              Create Job
            </Button>
          </Link>
        }
      />

      <SummaryStrip
        items={[
          { label: "Total jobs", value: total },
          { label: "Showing", value: jobs.length },
        ]}
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            aria-label="Search jobs"
            placeholder="Search by title, location..."
            className="pl-10 h-11 rounded-full bg-white/80"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="gap-2">
              <Filter className="w-4 h-4" />
              Filters
              {locationTypeFilters.length > 0 && (
                <Badge variant="secondary" className="ml-1 h-5 px-1.5">{locationTypeFilters.length}</Badge>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>Filter by work location</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {locationTypes.map(type => (
              <DropdownMenuCheckboxItem
                key={type}
                checked={locationTypeFilters.includes(type)}
                onCheckedChange={(checked) =>
                  setLocationTypeFilters(prev => checked ? [...prev, type] : prev.filter(t => t !== type))
                }
                className="capitalize"
              >
                {type.replace('_', ' ')}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="mb-6">
          <TabsTrigger value="all">All Jobs</TabsTrigger>
          <TabsTrigger value="published">Published</TabsTrigger>
          <TabsTrigger value="draft">Drafts</TabsTrigger>
          <TabsTrigger value="closed">Closed</TabsTrigger>
          <TabsTrigger value="paused">Paused</TabsTrigger>
        </TabsList>

        <TabsContent value={activeTab} className="outline-none mt-0">
          {filteredJobs.length > 0 ? (
            <StaggerGroup key={`${activeTab}-${debouncedSearch}-${locationTypeFilters.join()}`} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredJobs.map(job => (
                <StaggerItem key={job.id}>
                  <JobCard job={toJobCardData(job)} variant="recruiter" />
                </StaggerItem>
              ))}
            </StaggerGroup>
          ) : (
            <EmptyState
              icon={Briefcase}
              title={jobs.length === 0 ? "No jobs yet" : "No jobs found"}
              description={
                jobs.length === 0
                  ? "Create your first job to start building your team."
                  : "Try adjusting your search or filters to find what you're looking for."
              }
              action={jobs.length === 0 ? (
                <Link href="/recruiter/jobs/new/basic">
                  <Button><Plus className="w-4 h-4 mr-2" />Create Job</Button>
                </Link>
              ) : (
                <Button variant="outline" onClick={clearFilters}>Clear filters</Button>
              )}
            />
          )}
        </TabsContent>
      </Tabs>
      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border/60 pt-4">
          <p className="text-sm text-muted-foreground">Page {page} of {totalPages} · {total} jobs</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}
