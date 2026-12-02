import { Skeleton, SkeletonCard } from "@/components/ui/skeleton";

// Samma mått som sidan (page.tsx): på telefon sökfältet överst (inget sidhuvud),
// snabbraden och antalsraden; på bred skärm sökraden, sidofältet och rutnätet.
export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-2.5 pb-6 pt-2 sm:px-6 lg:py-10">
      <div className="lg:hidden">
        <Skeleton className="h-[50px] w-full rounded-full" />
        <div className="mt-1.5 flex h-11 items-center gap-4">
          {["w-16", "w-14", "w-12", "w-12", "w-10"].map((w, i) => (
            <Skeleton key={i} className={`h-3.5 ${w}`} />
          ))}
        </div>
        <div className="flex h-[34px] items-center">
          <Skeleton className="h-3 w-40" />
        </div>
      </div>
      <Skeleton className="hidden h-12 w-full rounded-full lg:block" />
      <div className="grid gap-6 lg:mt-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Skeleton className="hidden h-[28rem] w-full rounded-xl lg:block" />
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 md:gap-3.5 xl:grid-cols-4">
          {Array.from({ length: 12 }).map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      </div>
    </div>
  );
}
