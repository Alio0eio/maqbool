import React, { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@workspace/api-client-react";
import { getRecruiterCandidates, useRecruiterContext, type RecruiterCandidate } from "@/lib/recruiter-api";
import { CandidateCard } from "@/components/shared/candidate-card";
import { EmptyState } from "@/components/shared/empty-state";
import { SummaryStrip } from "@/components/shared/summary-strip";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@workspace/design-system/button";
import { Input } from "@workspace/design-system/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/design-system/tabs";
import { Badge } from "@workspace/design-system/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/design-system/dropdown-menu";
import { Search, Filter, Star, Send } from "lucide-react";

export default function RecruiterCandidates() {
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const [page, setPage] = useState(1);
  const [activeTab, setActiveTab] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [skillFilters, setSkillFilters] = useState<string[]>([]);
  const [savedIds, setSavedIds] = useState<number[]>([]);
  const pageSize = 20;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchTerm.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => setPage(1), [activeTab, debouncedSearch]);

  const candidatesQuery = useQuery({
    queryKey: ["recruiter-candidates", context.data?.user.id, companyId, {
      page, limit: pageSize, search: debouncedSearch, activeOnly: activeTab === "active",
    }],
    queryFn: ({ signal }) => getRecruiterCandidates({
      page, limit: pageSize, search: debouncedSearch || undefined, activeOnly: activeTab === "active",
    }, signal),
    enabled: companyId !== undefined,
    placeholderData: (previous) => previous,
  });
  const allCountQuery = useQuery({
    queryKey: ["recruiter-candidates", context.data?.user.id, companyId, { page: 1, limit: 1 }],
    queryFn: ({ signal }) => getRecruiterCandidates({ page: 1, limit: 1 }, signal),
    enabled: companyId !== undefined,
  });
  const activeCountQuery = useQuery({
    queryKey: ["recruiter-candidates", context.data?.user.id, companyId, { page: 1, limit: 1, activeOnly: true }],
    queryFn: ({ signal }) => getRecruiterCandidates({ page: 1, limit: 1, activeOnly: true }, signal),
    enabled: companyId !== undefined,
  });
  const candidates = candidatesQuery.data?.candidates ?? [];
  const totalCandidates = allCountQuery.data?.pagination.total ?? 0;
  const totalPages = candidatesQuery.data?.pagination.totalPages ?? 0;
  const totalActiveInPipeline = activeCountQuery.data?.pagination.total ?? 0;
  const allSkills = useMemo(
    () => Array.from(new Set(candidates.flatMap((candidate) => candidate.skills))).sort(),
    [candidates]
  );

  const filteredCandidates = candidates.filter((candidate) =>
    skillFilters.length === 0 || skillFilters.every((skill) => candidate.skills.includes(skill))
  );
  const savedCandidates = filteredCandidates.filter((candidate) => savedIds.includes(candidate.id));

  const toggleSave = (id: number) => {
    setSavedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const renderGrid = (list: RecruiterCandidate[]) => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {list.map(candidate => {
        return (
          <CandidateCard
            key={candidate.id}
            candidate={candidate}
            saved={savedIds.includes(candidate.id)}
            onToggleSave={() => toggleSave(candidate.id)}
          />
        );
      })}
    </div>
  );

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PageHeader
        title="Talent Pool"
        eyebrow={`${totalCandidates} candidate${totalCandidates === 1 ? "" : "s"} · ${totalActiveInPipeline} active in pipeline`}
        description="Discover and manage candidates across all jobs."
        actions={
          <Link href="/recruiter/status-updates">
            <Button variant="outline">
              <Send className="w-4 h-4 mr-2" />
              Send Status Update
            </Button>
          </Link>
        }
      />

      <SummaryStrip
        items={[
          { label: "Talent pool", value: totalCandidates },
          { label: "Active in pipeline", value: totalActiveInPipeline },
          { label: "Shortlisted", value: savedIds.length },
        ]}
      />

      <div className="flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            aria-label="Search candidates"
            placeholder="Search candidates by name, skills, or experience…"
            className="pl-10 h-11 rounded-full bg-white/80"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        {candidatesQuery.isPending && (
          <p role="status" className="py-3 text-sm text-muted-foreground">Loading candidates…</p>
        )}
        {candidatesQuery.isError && (
          <div className="py-3 space-y-3">
            <p role="alert" className="text-sm text-destructive">
              {candidatesQuery.error instanceof ApiError || candidatesQuery.error instanceof Error
                ? candidatesQuery.error.message
                : "We couldn’t load candidates."}
            </p>
            <Button variant="outline" onClick={() => void candidatesQuery.refetch()}>Retry</Button>
          </div>
        )}
        <div className="flex gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="gap-2">
                <Filter className="w-4 h-4" />
                Skills
                {skillFilters.length > 0 && (
                  <Badge variant="secondary" className="ml-1 h-5 px-1.5">{skillFilters.length}</Badge>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 max-h-72 overflow-y-auto">
              <DropdownMenuLabel>Filter by skill</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {allSkills.map(skill => (
                <DropdownMenuCheckboxItem
                  key={skill}
                  checked={skillFilters.includes(skill)}
                  onCheckedChange={(checked) =>
                    setSkillFilters(prev => checked ? [...prev, skill] : prev.filter(s => s !== skill))
                  }
                >
                  {skill}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {skillFilters.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setSkillFilters([])}>Clear filters</Button>
          )}
        </div>
      </div>

      {skillFilters.length > 0 && (
        <div className="flex flex-wrap gap-2 -mt-2" aria-label="Active skill filters">
          {skillFilters.map((skill) => (
            <button
              key={skill}
              type="button"
              onClick={() => setSkillFilters((prev) => prev.filter((s) => s !== skill))}
              aria-label={`Remove ${skill} filter`}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 text-primary px-3 py-1 text-[12.5px] font-medium hover:bg-primary/15 transition-colors"
            >
              {skill}
              <span aria-hidden>×</span>
            </button>
          ))}
        </div>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="mb-6">
          <TabsTrigger value="all">All Candidates ({activeTab === "all" ? totalCandidates : "—"})</TabsTrigger>
          <TabsTrigger value="active" className="gap-2">
            Active in Pipeline <Badge variant="default" className="h-5 px-1.5 ml-1">{totalActiveInPipeline}</Badge>
          </TabsTrigger>
          <TabsTrigger value="saved" className="gap-2">
            Saved <Star className="w-3.5 h-3.5 fill-yellow-500 text-yellow-500 ml-1" />
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all" className="outline-none mt-0">
          {filteredCandidates.length > 0 ? (
            renderGrid(filteredCandidates)
          ) : (
            <EmptyState
              title="No candidates found"
              description="Try adjusting your search or filters."
              action={
                <Button variant="outline" onClick={() => { setSearchTerm(""); setSkillFilters([]); }}>Clear search</Button>
              }
            />
          )}
        </TabsContent>
        <TabsContent value="active" className="outline-none mt-0">
          {activeTab === "active" && filteredCandidates.length > 0 ? (
            renderGrid(filteredCandidates)
          ) : (
            <EmptyState
              title="No candidates in an active pipeline"
              description="Candidates show up here once they're screening, interviewing, or awaiting a decision."
            />
          )}
        </TabsContent>
        <TabsContent value="saved" className="outline-none mt-0">
          {savedCandidates.length > 0 ? (
            renderGrid(savedCandidates)
          ) : (
            <EmptyState
              icon={Star}
              title="No saved candidates yet"
              description="Star a candidate's card to shortlist them here for quick access later."
            />
          )}
        </TabsContent>
      </Tabs>
      {activeTab !== "saved" && !candidatesQuery.isPending && !candidatesQuery.isError && totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border/60 pt-4">
          <p className="text-sm text-muted-foreground">
            Page {page} of {totalPages} · {candidatesQuery.data?.pagination.total} candidates
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}
