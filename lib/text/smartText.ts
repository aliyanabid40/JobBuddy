const WORK_MODE = /\b(remote|hybrid|on[- ]?site|work from home)\b/i;
const PLACE_NAMES = new Set([
  "new york", "new york city", "san francisco", "san francisco bay area",
  "los angeles", "chicago", "seattle", "boston", "austin", "denver",
  "london", "toronto", "singapore", "united states", "usa", "uk",
]);
const STATE_CODES = new Set(
  "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(" ")
);

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function isPlaceOrMode(text: string): boolean {
  const value = collapseWhitespace(text).replace(/[()[\]]/g, "").trim();
  if (!value) return false;
  if (WORK_MODE.test(value)) return true;
  const normalized = value.toLowerCase().replace(/\s+/g, " ");
  if (PLACE_NAMES.has(normalized)) return true;
  const state = value.match(/,\s*([A-Z]{2})(?:\s|$)/);
  if (state && STATE_CODES.has(state[1])) return true;
  return /^[A-Z][a-z]+(?: [A-Z][a-z]+){0,3},\s*[A-Z]{2}$/.test(value);
}

function capAtWordBoundary(text: string, max: number): string {
  if (text.length <= max) return text;
  const limit = Math.max(1, max - 1);
  const prefix = text.slice(0, limit);
  const boundary = prefix.lastIndexOf(" ");
  return `${(boundary > 0 ? prefix.slice(0, boundary) : prefix).trimEnd()}…`;
}

/** Separators that commonly trail scraped job titles (" -", " |", " •", " –"). */
const TRAILING_SEPARATOR = /[\s•|–—-]+$/u;

/** Trim trailing separators and whitespace left behind by title scraping. */
export function stripTrailingSeparators(text: string): string {
  return text.replace(TRAILING_SEPARATOR, "").trimEnd();
}

export function shortenJobTitle(title: string, company?: string | null): string {
  let cleaned = collapseWhitespace(title)
    .replace(/\s*\[[^\]]{1,40}\]\s*/g, " ")
    .replace(/\s+\(#?[A-Z0-9-]{4,}\)\s*/gi, " ");
  cleaned = stripTrailingSeparators(collapseWhitespace(cleaned));
  if (company?.trim()) {
    const escapedCompany = company.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const suffix = new RegExp(`\\s+at\\s+${escapedCompany}(?=\\s*(?:•|\\||–|—|-|$))`, "i");
    cleaned = collapseWhitespace(cleaned.replace(suffix, ""));
  }
  const pieces = cleaned.split(/\s(?:•|\||–|—|-)\s/);
  let role = pieces[0] ?? cleaned;
  for (const tail of pieces.slice(1)) {
    if (isPlaceOrMode(tail)) break;
    role += ` • ${tail}`;
  }
  return capAtWordBoundary(stripTrailingSeparators(collapseWhitespace(role)), 60);
}

export interface LocationSummary {
  locations: string;
  workMode: string | null;
}

export function summarizeLocations(list: readonly string[]): LocationSummary {
  const places: string[] = [];
  let workMode: string | null = null;
  for (const item of list) {
    const value = collapseWhitespace(item);
    const mode = value.match(WORK_MODE)?.[0];
    if (mode) workMode ??= /^on/i.test(mode) ? "On-site" : mode.replace(/\b\w/g, (c) => c.toUpperCase());
    const place = collapseWhitespace(value.replace(WORK_MODE, "").replace(/[()[\]]/g, ""));
    if (place && !places.some((known) => known.toLowerCase() === place.toLowerCase())) {
      places.push(place);
    }
  }
  const visible = places.slice(0, 2);
  const remainder = places.length - visible.length;
  return {
    locations: `${visible.join(", ")}${remainder > 0 ? ` +${remainder}` : ""}`,
    workMode,
  };
}

export function middleEllipsis(text: string, max: number): string {
  if (max < 1 || text.length <= max) return text;
  if (max === 1) return "…";
  const available = max - 1;
  const start = Math.ceil(available / 2);
  const end = Math.floor(available / 2);
  return `${text.slice(0, start)}…${end ? text.slice(-end) : ""}`;
}
