import { cn } from "@/lib/utils";

export interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return <div className={cn("skeleton", className)} />;
}

export interface SkeletonTextProps {
  lines?: number;
  className?: string;
}

export function SkeletonText({ lines = 3, className }: SkeletonTextProps) {
  return (
    <div className={cn("space-y-2", className)}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className={cn("h-4", i === lines - 1 ? "w-2/3" : "w-full")}
        />
      ))}
    </div>
  );
}

/** Skeleton format som ett produktkort. */
export function SkeletonCard({ className }: SkeletonProps) {
  return (
    // Samma form som produktkortet (nya utseendet 2026-12-01): hårlinje, 20 px rundning,
    // namn → set → pris → lager + rund "+".
    <div className={cn("overflow-hidden rounded-[20px] border border-surface-border", className)}>
      <Skeleton className="aspect-square w-full rounded-none" />
      <div className="space-y-2.5 px-3 pb-2 pt-1">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-6 w-20" />
        <div className="flex h-11 items-center justify-between">
          <Skeleton className="h-3 w-12" />
          <Skeleton className="h-11 w-11 rounded-full" />
        </div>
      </div>
    </div>
  );
}
