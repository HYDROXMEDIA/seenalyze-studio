// The web pages the app links to. SEENALYZE pages follow the configured dashboard address.
import type { AppLink } from "../shared/types";
import { seenalyzeOrigin } from "./seenalyze/account";

const EXTERNAL: Partial<Record<AppLink, string>> = {
  source: "https://github.com/HYDROXMEDIA/seenalyze-studio",
  youtubeTerms: "https://www.youtube.com/t/terms",
  googlePrivacy: "https://policies.google.com/privacy",
  googlePermissions: "https://myaccount.google.com/permissions",
};

const PAGES: Partial<Record<AppLink, string>> = {
  help: "/contact",
  account: "/account",
  devices: "/account#devices",
  plan: "/account#plan",
  deleteAccount: "/dashboard/account-deletion",
};

export function appLinkUrl(link: AppLink): string {
  return EXTERNAL[link] ?? `${seenalyzeOrigin()}${PAGES[link] ?? `/${link}`}`;
}
