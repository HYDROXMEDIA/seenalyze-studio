import { cn } from "@/lib/utils";

/** The one loading indicator; `label` is what screen readers announce. */
export function Spinner({ label, className }: { label: string; className?: string }) {
  return <span role="status" aria-label={label} className={cn("inline-block size-5 shrink-0 animate-spin rounded-full border-2 border-muted border-t-foreground", className)} />;
}
