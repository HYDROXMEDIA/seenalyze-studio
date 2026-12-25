import { useTranslations } from "use-intl";
import { AppLinkButton } from "@/components/AppLinkButton";

const LINKS = ["youtubeTerms", "googlePrivacy", "googlePermissions"] as const;

/** The links YouTube API Services require wherever a YouTube account can be connected. */
export function YouTubeLegalLinks() {
  const t = useTranslations("links");
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
      {LINKS.map((link) => (
        <AppLinkButton key={link} link={link} variant="ghost" className="h-auto p-0 text-xs text-muted-foreground underline hover:bg-transparent dark:hover:bg-transparent">
          {t(link)}
        </AppLinkButton>
      ))}
    </p>
  );
}
