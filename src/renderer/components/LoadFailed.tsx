import { useTranslations } from "use-intl";
import { Button } from "@/components/ui/button";

/** Says that something could not be loaded, with the retry in the same place. */
export function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const tc = useTranslations("common");
  return (
    <div className="grid justify-items-center gap-3 py-6 text-center">
      <p role="alert" className="text-sm text-destructive">{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {tc("retry")}
      </Button>
    </div>
  );
}
