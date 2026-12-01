import { Skeleton } from "@/components/ui/skeleton";

/**
 * Samlingens laddskelett — NYA vyns form, och ingen sajtrubrik på telefonen. Skelettet ritas innan
 * sidan vet vem som tittar; ett skelett i en annan form än sidan blinkar förbi som "en annan app"
 * (ägaren 2026-12-01).
 */
export default function Loading() {
  return (
    <>
      <style>{`@media (max-width: 1023.98px){[data-mobile-site-header]{display:none}}`}</style>
      <div className="-mt-3 px-1.5 pb-6 lg:mt-0 lg:flex lg:gap-11 lg:px-0" aria-hidden="true">
        <div className="hidden w-[232px] flex-none flex-col gap-2 lg:flex">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[52px] w-full rounded-[14px]" />
          ))}
        </div>
        <div className="min-w-0 lg:flex-1">
          <div className="flex h-11 items-center justify-between lg:hidden">
            <Skeleton className="h-11 w-36 rounded-full" />
            <Skeleton className="h-11 w-11 rounded-full" />
          </div>
          <div className="mt-2.5 h-11 border-b border-[#1f1f23] lg:mt-0" />
          <div className="lg:mt-7 lg:flex lg:items-end lg:gap-10">
            <div className="mt-6 flex flex-col items-center gap-3 lg:mt-0 lg:w-80 lg:flex-none lg:items-start">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-12 w-48" />
              <Skeleton className="h-9 w-56" />
            </div>
            <Skeleton className="mt-5 h-[132px] w-full rounded-lg lg:mt-0 lg:h-[150px] lg:flex-1" />
          </div>
          <Skeleton className="mt-12 h-12 w-full rounded-full lg:mt-8 lg:w-[340px]" />
          <div className="mt-[18px] grid grid-cols-3 gap-x-2.5 gap-y-[18px] lg:mt-[22px] lg:grid-cols-6 lg:gap-x-[18px] lg:gap-y-[26px]">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="aspect-[63/88] w-full rounded-md" />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
