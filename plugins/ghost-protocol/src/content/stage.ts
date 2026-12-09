// Where a content machine is bought and run: Megatech's order service and website, one pair per stage. A community picks its stage by its
// host: a community under megatech-staging.systems uses staging, every other one production. A tester can point any community at staging
// with the override key below in this computer's browser storage (the value `staging` or `production`).
import type { Product } from "../gp/config";

export type Stage = "production" | "staging";

export type StageInfo = Readonly<{
  /** The order service: every call of the content machine goes here, with the plugin's session. */
  api: string;
  /** The website: the buy page, where the person signs in to Megatech and pays. */
  site: string;
  /** The media bucket's S3 origin: the address a presigned listing link of this stage points at. */
  media: string;
}>;

export const STAGES: Readonly<Record<Stage, StageInfo>> = {
  production: {
    api: "https://content-api.megatech.systems",
    site: "https://megatech.systems",
    media: "https://d1b59827fd00f22e15134cd7528f2468.r2.cloudflarestorage.com",
  },
  staging: {
    api: "https://content-api.megatech-staging.systems",
    site: "https://megatech-staging.systems",
    media: "https://6b04048c38c73e01c0a910397df2f45e.r2.cloudflarestorage.com",
  },
};

/** The browser-storage key a tester sets to `staging` (or `production`) to choose the stage whatever the community. */
export const STAGE_OVERRIDE_KEY = "megatech.ghost-protocol.content-stage";

const STAGING_ZONE = "megatech-staging.systems";

/** A community's `wss://` address, as Buzz hands it to a type: an `https:` origin becomes `wss:`, the host is lower case, no trailing slash. */
export function communityOf(origin: string): string {
  const trimmed = origin.trim().replace(/\/+$/, "");
  const swapped = trimmed.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");
  try {
    const url = new URL(swapped);
    return `${url.protocol}//${url.host.toLowerCase()}${url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return swapped;
  }
}

export function stageFor(community: string, override?: string | null): Stage {
  if (override === "staging" || override === "production") return override;
  let host = "";
  try {
    host = new URL(community).hostname.toLowerCase();
  } catch {
    return "production";
  }
  return host === STAGING_ZONE || host.endsWith(`.${STAGING_ZONE}`) ? "staging" : "production";
}

/** The override, read from this computer's browser storage, or null. */
export function readOverride(): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(STAGE_OVERRIDE_KEY);
  } catch {
    return null;
  }
}

/** Sets the override on this computer (`staging`), or takes it away (`null`): the switch on the buy form. False when the storage would not take it. */
export function writeOverride(stage: Stage | null): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    if (stage === null) localStorage.removeItem(STAGE_OVERRIDE_KEY);
    else localStorage.setItem(STAGE_OVERRIDE_KEY, stage);
    return true;
  } catch {
    return false;
  }
}

/** Each hosted machine's buy page on the website. */
const BUY_PAGE: Readonly<Record<Product, string>> = { content: "/buy/content-machine/", ripper: "/buy/ripper/", personal: "/buy/personal/" };

/** The website's buy page for a code the plugin has proven: Megatech's sign-in and the payment are there. The content machine's, unless `product` is Ripper. */
export const buyUrl = (stage: Stage, code: string, product: Product = "content"): string => `${STAGES[stage].site}${BUY_PAGE[product]}?code=${encodeURIComponent(code)}`;
