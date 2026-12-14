import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@workspace/design-system/command";
import { useAuth } from "@/lib/auth";
import { getRecruiterCandidates, useRecruiterContext, useRecruiterJobSearch } from "@/lib/recruiter-api";
import { useQuery } from "@tanstack/react-query";
import {
  LayoutDashboard,
  Briefcase,
  Users,
  KanbanSquare,
  Calendar,
  Award,
  MessageSquare,
  BarChart3,
  Search as SearchIcon,
  Bookmark,
  UserCircle,
  LoaderCircle,
} from "lucide-react";

const RECRUITER_PAGES = [
  { label: "Dashboard", href: "/recruiter/dashboard", icon: LayoutDashboard },
  { label: "Jobs", href: "/recruiter/jobs", icon: Briefcase },
  { label: "Candidates", href: "/recruiter/candidates", icon: Users },
  { label: "Pipeline", href: "/recruiter/pipeline", icon: KanbanSquare },
  { label: "Interviews", href: "/recruiter/interviews", icon: Calendar },
  { label: "Offers", href: "/recruiter/offers", icon: Award },
  { label: "Messages", href: "/recruiter/messages", icon: MessageSquare },
  { label: "Reports", href: "/recruiter/reports", icon: BarChart3 },
];

const CANDIDATE_PAGES = [
  { label: "Dashboard", href: "/candidate/dashboard", icon: LayoutDashboard },
  { label: "Find Jobs", href: "/candidate/jobs", icon: SearchIcon },
  { label: "Saved Jobs", href: "/candidate/saved", icon: Bookmark },
  { label: "Interviews", href: "/candidate/interviews", icon: Calendar },
  { label: "Messages", href: "/candidate/messages", icon: MessageSquare },
  { label: "Profile", href: "/candidate/profile", icon: UserCircle },
];

/** Global ⌘K / Ctrl+K palette. Mount once per shell (role-aware). */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [, setLocation] = useLocation();
  const { role } = useAuth();
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const jobsQuery = useRecruiterJobSearch(search, open && role === "recruiter");
  const candidatesQuery = useQuery({
    queryKey: ["recruiter-candidates", context.data?.user.id, companyId, {
      page: 1, limit: 6, search: search.trim(),
    }],
    queryFn: ({ signal }) => getRecruiterCandidates({
      page: 1,
      limit: 6,
      search: search.trim(),
    }, signal),
    enabled: open && role === "recruiter" && Boolean(search.trim()) && companyId !== undefined,
  });

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!role) return null;

  const pages = role === "recruiter" ? RECRUITER_PAGES : CANDIDATE_PAGES;
  const go = (href: string) => {
    setOpen(false);
    setSearch("");
    setLocation(href);
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setSearch("");
      }}
    >
      <CommandInput
        value={search}
        onValueChange={setSearch}
        placeholder="Jump to a page, job, or candidate…"
        maxLength={200}
      />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup heading="Pages">
          {pages.map((p) => (
            <CommandItem key={p.href} onSelect={() => go(p.href)}>
              <p.icon className="mr-2 h-4 w-4" />
              {p.label}
            </CommandItem>
          ))}
        </CommandGroup>
        {role === "recruiter" && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Jobs">
              {!search.trim() ? (
                <CommandItem disabled value="search jobs">
                  Type to search your jobs.
                </CommandItem>
              ) : jobsQuery.isDebouncing || jobsQuery.isPending || jobsQuery.isFetching ? (
                <CommandItem disabled value={search} className="text-muted-foreground" role="status">
                  <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Searching jobs…
                </CommandItem>
              ) : jobsQuery.isError ? (
                <CommandItem value={search} onSelect={() => void jobsQuery.refetch()}>
                  Retry job search: {jobsQuery.error instanceof Error ? jobsQuery.error.message : "request failed"}
                </CommandItem>
              ) : jobsQuery.data?.jobs.length ? (
                jobsQuery.data.jobs.map((job) => (
                  <CommandItem
                    key={job.id}
                    value={`${job.title} ${job.department ?? ""} ${job.location}`}
                    onSelect={() => go(`/recruiter/jobs/${job.id}/applicants`)}
                  >
                    <Briefcase className="mr-2 h-4 w-4" />
                    <span className="min-w-0">
                      <span className="block truncate">{job.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {job.department || job.location} · {job.status}
                      </span>
                    </span>
                  </CommandItem>
                ))
              ) : (
                <CommandItem disabled value={search} className="text-muted-foreground">
                  No jobs match “{search.trim()}”.
                </CommandItem>
              )}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Candidates">
              {!search.trim() ? (
                <CommandItem disabled value="search candidates">Type to search authorized candidates.</CommandItem>
              ) : candidatesQuery.isPending || candidatesQuery.isFetching ? (
                <CommandItem disabled value={search} className="text-muted-foreground" role="status">
                  <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Searching candidates…
                </CommandItem>
              ) : candidatesQuery.isError ? (
                <CommandItem value={`retry candidates ${search}`} onSelect={() => void candidatesQuery.refetch()}>
                  Retry candidate search: {candidatesQuery.error instanceof Error ? candidatesQuery.error.message : "request failed"}
                </CommandItem>
              ) : candidatesQuery.data?.candidates.length ? (
                candidatesQuery.data.candidates.map((candidate) => (
                  <CommandItem key={candidate.id} onSelect={() => go(`/recruiter/candidates/${candidate.id}`)}>
                    <Users className="mr-2 h-4 w-4" />
                    {candidate.name}
                  </CommandItem>
                ))
              ) : (
                <CommandItem disabled value={`no candidates ${search}`} className="text-muted-foreground">
                  No authorized candidates match “{search.trim()}”.
                </CommandItem>
              )}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
}
