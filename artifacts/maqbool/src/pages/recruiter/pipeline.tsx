import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/design-system/avatar";
import { CardContent } from "@workspace/design-system/card";
import { PageHeader } from "@/components/shared/page-header";
import { ViewfinderCard } from "@/components/shared/viewfinder-card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/design-system/select";
import { ScrollArea, ScrollBar } from "@workspace/design-system/scroll-area";
import { cn } from "@workspace/design-system/utils";
import { Inbox, MoreHorizontal } from "lucide-react";
import { Link, useSearchParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@workspace/api-client-react";
import { getRecruiterPipeline, useRecruiterApplicationStageMutation, useRecruiterContext, type RecruiterPipeline } from "@/lib/recruiter-api";
import { toast } from "@workspace/design-system/hooks/use-toast";
import { Button } from "@workspace/design-system/button";

const STAGES = ["applied", "screening", "interview", "decision", "offer", "hired", "rejected"];

/** Each stage carries a color so a column reads at a glance, not just by label. */
const STAGE_META: Record<string, { dot: string; bar: string; label: string }> = {
  applied: { dot: "bg-slate-400", bar: "from-slate-300 to-slate-400", label: "Applied" },
  screening: { dot: "bg-secondary", bar: "from-secondary/60 to-secondary", label: "Screening" },
  interview: { dot: "bg-primary", bar: "from-primary/60 to-primary", label: "Interview" },
  decision: { dot: "bg-warning", bar: "from-amber-300 to-warning", label: "Decision" },
  offer: { dot: "bg-success", bar: "from-emerald-300 to-success", label: "Offer" },
  hired: { dot: "bg-success", bar: "from-emerald-400 to-success", label: "Hired" },
  rejected: { dot: "bg-destructive", bar: "from-red-300 to-destructive", label: "Rejected" },
};

// A card starts tracking the pointer immediately on press, but only commits
// to a drag (spawning the portal ghost) past a small movement threshold —
// this is what keeps a plain tap on the name link or the kebab menu working.
const DRAG_THRESHOLD_PX = 8;

type PipelineApplication = RecruiterPipeline["stages"][number]["applications"][number];

interface DragState {
  app: PipelineApplication;
  candidate: PipelineApplication["candidate"];
  originStage: string;
  pointerId: number;
  /** Where inside the card the pointer grabbed it, so the ghost keeps that
   *  exact point under the cursor instead of snapping to its center. */
  grabDx: number;
  grabDy: number;
  width: number;
  startX: number;
  startY: number;
  active: boolean; // past the movement threshold
}

export default function PipelineKanban() {
  const [selectedJobId, setSelectedJobId] = useState<number | "all">("all");
  const [searchParams] = useSearchParams();
  const columnRefs = useRef<Partial<Record<string, HTMLDivElement>>>({});
  const context = useRecruiterContext();
  const companyId = context.data?.activeCompany?.id;
  const pipelineQuery = useQuery({
    queryKey: ["recruiter-pipeline", context.data?.user.id, companyId],
    queryFn: ({ signal }) => getRecruiterPipeline(undefined, signal),
    enabled: companyId !== undefined,
  });
  const stageMutation = useRecruiterApplicationStageMutation();
  const drag = useRef<DragState | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [ghostPos, setGhostPos] = useState({ x: 0, y: 0 });
  const [hoverStage, setHoverStage] = useState<string | null>(null);

  const allApplications = useMemo(
    () => pipelineQuery.data?.stages.flatMap((stage) => stage.applications) ?? [],
    [pipelineQuery.data],
  );
  const jobOptions = useMemo(() => {
    const jobs = new Map<number, PipelineApplication["job"]>();
    for (const application of allApplications) jobs.set(application.job.id, application.job);
    return Array.from(jobs.values()).sort((left, right) => left.title.localeCompare(right.title));
  }, [allApplications]);
  const applications = selectedJobId === "all"
    ? allApplications
    : allApplications.filter((application) => application.job.id === selectedJobId);
  const effectiveStage = (application: PipelineApplication) => application.stage;

  // `/recruiter/pipeline?stage=Applied` (linked from the dashboard's Pipeline
  // Health tiles) should land on and highlight that column, not just navigate here.
  const rawStageParam = searchParams.get("stage");
  const highlightedStage = rawStageParam
    ? STAGES.find((s) => s === rawStageParam.toLowerCase()) ?? null
    : null;

  useEffect(() => {
    if (highlightedStage) {
      columnRefs.current[highlightedStage]?.scrollIntoView({
        behavior: "smooth",
        inline: "start",
        block: "nearest",
      });
    }
  }, [highlightedStage]);

  function stageAtPoint(x: number, y: number): string | null {
    for (const stage of STAGES) {
      const el = columnRefs.current[stage];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return stage;
    }
    return null;
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>, app: PipelineApplication, candidate: PipelineApplication["candidate"]) {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Some input sequences (e.g. a stale/synthetic pointer id) can't be
      // captured — dragging still works via the regular bubbling handlers.
    }
    drag.current = {
      app,
      candidate,
      originStage: effectiveStage(app),
      pointerId: e.pointerId,
      grabDx: e.clientX - rect.left,
      grabDy: e.clientY - rect.top,
      width: rect.width,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;

    if (!d.active) {
      const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
      if (dist < DRAG_THRESHOLD_PX) return;
      d.active = true;
      setDragState({ ...d });
    }

    setGhostPos({ x: e.clientX - d.grabDx, y: e.clientY - d.grabDy });
    setHoverStage(stageAtPoint(e.clientX, e.clientY));
  }

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (d.active) {
      const dropStage = stageAtPoint(e.clientX, e.clientY);
      if (dropStage && dropStage !== d.originStage) {
        void stageMutation.mutateAsync({ applicationId: d.app.applicationId, stage: dropStage })
          .catch((error: unknown) => toast({
            title: "Couldn't move application",
            description: error instanceof Error ? error.message : "Please try again.",
            variant: "destructive",
          }));
      }
    }
    drag.current = null;
    setDragState(null);
    setHoverStage(null);
  }

  const isDragging = dragState !== null;

  if (pipelineQuery.isPending) {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading pipeline…</p>;
  }
  if (pipelineQuery.isError) {
    const message = pipelineQuery.error instanceof ApiError || pipelineQuery.error instanceof Error
      ? pipelineQuery.error.message
      : "Please try again.";
    return (
      <div className="py-12 text-center space-y-3">
        <p role="alert" className="text-sm text-destructive">We couldn’t load the pipeline. {message}</p>
        <Button variant="outline" onClick={() => void pipelineQuery.refetch()}>Retry</Button>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PageHeader
        title="Interview Pipeline"
        eyebrow={`${applications.length} applications · ${STAGES.length} stages`}
        description="Track candidates across all stages — drag a card to move it."
        className="mb-6"
        actions={
          <Select value={selectedJobId.toString()} onValueChange={(val) => setSelectedJobId(val === "all" ? "all" : Number(val))}>
            <SelectTrigger className="w-[250px]">
              <SelectValue placeholder="All Jobs" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Jobs</SelectItem>
              {jobOptions.map((job) => (
                <SelectItem key={job.id} value={job.id.toString()}>{job.title}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <div className="relative flex-1 min-h-0">
        <ScrollArea className="flex-1 w-full h-full whitespace-nowrap pb-4">
          <ScrollBar orientation="horizontal" />
          <div className="flex gap-4 h-full min-h-[500px] items-start pb-4">
            {STAGES.map(stage => {
              const stageApps = applications.filter((application) => effectiveStage(application) === stage);
              const isHighlighted = stage === highlightedStage;
              const isDropTarget = isDragging && hoverStage === stage;

              return (
                <div
                  key={stage}
                  ref={(el) => { columnRefs.current[stage] = el ?? undefined; }}
                  className={cn(
                    "relative w-[320px] flex-shrink-0 flex flex-col h-full overflow-hidden bg-white/55 backdrop-blur-sm rounded-2xl border transition-[background-color,border-color,box-shadow,transform] duration-200",
                    isDropTarget
                      ? "border-secondary/60 bg-secondary/[0.06] shadow-[0_0_0_4px_hsl(var(--secondary)/0.12)] scale-[1.01]"
                      : isHighlighted
                        ? "border-primary ring-2 ring-primary/30"
                        : "border-border/60"
                  )}
                >
                  <div aria-hidden className={cn("h-1 w-full bg-gradient-to-r", STAGE_META[stage].bar)} />
                  <div className="px-4 py-3.5 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span aria-hidden className={cn("w-2 h-2 rounded-full", STAGE_META[stage].dot)} />
                      <h3 className="text-[13.5px] font-semibold text-foreground tracking-[-0.01em]">{STAGE_META[stage].label}</h3>
                    </div>
                    <span className="min-w-6 text-center bg-white border border-border/70 text-foreground px-2 py-0.5 rounded-full text-[12px] font-semibold tabular-nums shadow-[0_1px_2px_rgba(16,24,40,0.05)]">
                      {stageApps.length}
                    </span>
                  </div>

                  <ScrollArea className="flex-1 p-3">
                    {stageApps.length === 0 ? (
                      <div
                        className={cn(
                          "flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed py-10 text-center transition-colors",
                          isDropTarget ? "border-secondary/50 text-secondary" : "border-border text-muted-foreground",
                        )}
                      >
                        <Inbox className="w-5 h-5" strokeWidth={1.75} />
                        <p className="text-[12.5px] font-medium">{isDropTarget ? "Drop to move here" : `No one in ${STAGE_META[stage].label.toLowerCase()}`}</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {stageApps.map((app) => {
                          const candidate = app.candidate;
                          const isBeingDragged = dragState?.app.applicationId === app.applicationId;

                          return (
                            <ViewfinderCard
                              key={app.applicationId}
                              initial={{ opacity: 0, scale: 0.94 }}
                              animate={{ opacity: isBeingDragged ? 0 : 1, scale: 1 }}
                              transition={{ type: "spring", bounce: 0, duration: 0.3 }}
                              className="cursor-grab active:cursor-grabbing group touch-none"
                              onPointerDown={(e: React.PointerEvent<HTMLDivElement>) => handlePointerDown(e, app, candidate)}
                              onPointerMove={handlePointerMove}
                              onPointerUp={endDrag}
                              onPointerCancel={endDrag}
                            >
                              <CardContent className="p-4">
                                <div className="flex justify-between items-start gap-2 mb-3">
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <Avatar className="w-8 h-8 ring-2 ring-white shadow-[0_0_0_1px_hsl(var(--border))] shrink-0">
                                      <AvatarImage src={candidate.avatarUrl!} />
                                      <AvatarFallback>{candidate.name.substring(0, 2).toUpperCase()}</AvatarFallback>
                                    </Avatar>
                                    <div className="min-w-0">
                                      <Link href={`/recruiter/candidates/${candidate.id}`}>
                                        <h4 className="font-semibold text-[13.5px] text-foreground hover:text-primary transition-colors line-clamp-1">{candidate.name}</h4>
                                      </Link>
                                      <div className="text-[12px] text-muted-foreground line-clamp-1">
                                        {app.job.title}
                                      </div>
                                    </div>
                                  </div>
                                  <button type="button" aria-label={`More actions for ${candidate.name}`} className="text-muted-foreground hover:text-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity shrink-0 rounded-md p-1 -m-1">
                                    <MoreHorizontal className="w-4 h-4" />
                                  </button>
                                </div>

                              </CardContent>
                            </ViewfinderCard>
                          );
                        })}
                      </div>
                    )}
                  </ScrollArea>
                </div>
              );
            })}
          </div>
          <ScrollBar orientation="horizontal" />
        </ScrollArea>

        {/* Scroll-edge hint: fades the right edge when the board has more
           columns than fit on screen, instead of a hard clip. */}
        <div className="pointer-events-none absolute top-0 right-0 bottom-4 w-16 bg-gradient-to-l from-surface-bg to-transparent" />
      </div>

      {dragState && createPortal(
        <motion.div
          className="fixed z-50 pointer-events-none"
          style={{ left: ghostPos.x, top: ghostPos.y, width: dragState.width }}
          initial={{ scale: 1, rotate: 0 }}
          animate={{ scale: 1.04, rotate: -1.5 }}
          transition={{ type: "spring", bounce: 0.3, duration: 0.25 }}
        >
          <ViewfinderCard className="shadow-2xl ring-1 ring-primary/20">
            <CardContent className="p-4">
              <div className="flex items-center gap-2 min-w-0">
                <Avatar className="w-8 h-8 ring-2 ring-white shadow-[0_0_0_1px_hsl(var(--border))] shrink-0">
                  <AvatarImage src={dragState.candidate.avatarUrl ?? ""} />
                  <AvatarFallback>{dragState.candidate.name.substring(0, 2).toUpperCase()}</AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <h4 className="font-semibold text-[13.5px] text-foreground line-clamp-1">{dragState.candidate.name}</h4>
                  <div className="text-[12px] text-muted-foreground line-clamp-1">
                    {dragState.app.job.title}
                  </div>
                </div>
              </div>
            </CardContent>
          </ViewfinderCard>
        </motion.div>,
        document.body
      )}
    </div>
  );
}
