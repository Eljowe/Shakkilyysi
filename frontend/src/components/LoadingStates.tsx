import { Loader2 } from "lucide-react";

export function LoadingSpinner({ label = "Loading..." }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2.5 py-10 text-xs text-[#a39e93]"
    >
      <Loader2
        aria-hidden="true"
        className="h-4 w-4 text-[#9cc668] motion-safe:animate-spin"
      />
      <span>{label}</span>
    </div>
  );
}

export function CardSkeleton({ heightClass = "h-32" }: { heightClass?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`${heightClass} rounded-xl border border-[#2e2c27] bg-[#1e1d1a]/80`}
    />
  );
}

export function BoardPageSkeleton({ label = "Loading board..." }: { label?: string }) {
  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
      <div
        aria-hidden="true"
        className="h-14 rounded-xl border border-[#2e2c27] bg-[#1e1d1a]/80"
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <div className="flex aspect-square w-full items-center justify-center rounded-xl border border-[#2e2c27] bg-[#1e1d1a]">
            <LoadingSpinner label={label} />
          </div>
        </div>
        <div className="space-y-4 lg:col-span-5">
          <CardSkeleton heightClass="h-36" />
          <CardSkeleton heightClass="h-64" />
        </div>
      </div>
    </div>
  );
}
