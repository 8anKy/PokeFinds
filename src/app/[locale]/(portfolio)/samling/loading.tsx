import { Skeleton } from "@/components/ui/skeleton";

/**
 * Laddskelettet ritas INNAN sidan vet vem som tittar. När nya samlingen är släppt för alla
 * (`FEATURE_SAMLING_V2_PUBLIC=1`) ska telefonen därför få NYA vyns skelett och ingen sajtrubrik —
 * annars blinkar den gamla vyn förbi i en bråkdels sekund innan den nya ritas (ägaren 2026-12-01).
 * Bred skärm har gamla vyn kvar och får gamla skelettet.
 */
function OldSkeleton() {
  return (
    <div className="space-y-8">
      <Skeleton className="h-8 w-48" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-72 w-full rounded-xl" />
      <div className="space-y-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full rounded-lg" />
        ))}
      </div>
    </div>
  );
}

export default function Loading() {
  if ((process.env.FEATURE_SAMLING_V2_PUBLIC ?? "").trim() !== "1") return <OldSkeleton />;
  return (
    <>
      <style>{`@media (max-width: 1023.98px){[data-mobile-site-header]{display:none}}`}</style>
      <div className="-mt-3 px-1.5 pb-6 lg:hidden" aria-hidden="true">
        <div className="flex h-11 items-center justify-between">
          <Skeleton className="h-11 w-36 rounded-full" />
          <Skeleton className="h-11 w-11 rounded-full" />
        </div>
        <div className="mt-2.5 h-11 border-b border-[#1f1f23]" />
        <div className="mt-6 flex flex-col items-center gap-3">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-12 w-48" />
          <Skeleton className="h-9 w-56" />
        </div>
        <Skeleton className="mt-5 h-[132px] w-full rounded-lg" />
        <Skeleton className="mt-12 h-12 w-full rounded-full" />
        <div className="mt-[18px] grid grid-cols-3 gap-x-2.5 gap-y-[18px]">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="aspect-[63/88] w-full rounded-md" />
          ))}
        </div>
      </div>
      <div className="hidden lg:block">
        <OldSkeleton />
      </div>
    </>
  );
}
