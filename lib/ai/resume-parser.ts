import { extractText, extractLinks } from "unpdf";
import mammoth from "mammoth";
import { createGeminiClient, getGeminiApiKeys, getGeminiCandidateModels } from "./gemini";
import { ParsedResumeData, ParsedResumeSchema } from "@/features/resume/schema";

/** Visible text plus every real hyperlink found in the document. */
export interface ResumeContent {
  text: string;
  links: string[];
}

/**
 * Extracts the visible text AND the clickable link annotations from a resume.
 *
 * PDF hyperlinks are stored as `/Annots -> /Link -> /URI` objects and are NOT
 * part of the text stream, so `extractText` alone silently drops every project
 * and certification URL. Returning them separately lets the AI match the right
 * URL to the right entry instead of guessing from truncated text fragments.
 */
export async function extractResumeContent(
  buffer: Buffer,
  fileType: "pdf" | "docx"
): Promise<ResumeContent> {
  if (fileType === "pdf") {
    const bytes = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength
    ) as ArrayBuffer;

    // PDF.js TRANSFERS (detaches) the ArrayBuffer into its worker on every
    // extract call, so each call needs its own independent copy of the bytes —
    // otherwise the second call reuses a detached buffer and throws
    // "Cannot transfer object of unsupported type." Both copies are made here,
    // before either call runs, while the source is still live.
    const textBytes = new Uint8Array(bytes);
    const linkBytes = new Uint8Array(bytes.slice(0));

    let combined = "";
    try {
      const { text } = await extractText(textBytes, { mergePages: true });
      combined = Array.isArray(text) ? text.join("\n") : (text ?? "");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to parse PDF document.";
      throw new Error(`PDF extraction failed: ${msg}`);
    }

    // Link annotations are best-effort: a malformed PDF must not fail the whole
    // parse, and older/mocked unpdf builds may not expose `extractLinks`.
    let annotationLinks: string[] = [];
    try {
      if (typeof extractLinks === "function") {
        const { links } = await extractLinks(linkBytes);
        annotationLinks = (links ?? []).map((l) => String(l));
      }
    } catch {
      annotationLinks = [];
    }

    // Explicit post-extraction length guard — fail fast before hitting Gemini
    const trimmed = combined.trim();
    if (trimmed.length === 0) {
      throw new Error(
        "PDF text extraction returned empty content. The file may be image-only (scanned). Please upload a text-based PDF or a DOCX file instead."
      );
    }
    if (trimmed.length < 30) {
      throw new Error(
        `PDF text extraction returned too little text (${trimmed.length} chars). The file may be corrupted or image-only.`
      );
    }

    return {
      text: trimmed,
      links: mergeLinks(annotationLinks, extractUrlsFromText(trimmed)),
    };
  }

  if (fileType === "docx") {
    let text = "";
    try {
      const result = await mammoth.extractRawText({ buffer });
      text = result.value ?? "";
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to parse DOCX document.";
      throw new Error(`DOCX extraction failed: ${msg}`);
    }

    // Explicit post-extraction length guard
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      throw new Error(
        "DOCX text extraction returned empty content. The file may be corrupted or contain only images."
      );
    }
    if (trimmed.length < 30) {
      throw new Error(
        `DOCX text extraction returned too little text (${trimmed.length} chars). The file may be corrupted.`
      );
    }

    // `extractRawText` returns only the visible display text ("Live Demo",
    // "GitHub", "[Credential]") and silently drops every hyperlink target, so
    // project and certification URLs are lost. DOCX hyperlinks live in the
    // OOXML relationships (word/_rels/document.xml.rels); converting to HTML
    // surfaces the real `<a href="...">` targets, which are harvested here
    // (best-effort — a malformed file must not fail the parse).
    let htmlLinks: string[] = [];
    try {
      const html = await mammoth.convertToHtml({ buffer });
      htmlLinks = Array.from((html.value ?? "").matchAll(/href="([^"]+)"/g), (m) => m[1]);
    } catch {
      htmlLinks = [];
    }

    return { text: trimmed, links: mergeLinks(htmlLinks, extractUrlsFromText(trimmed)) };
  }

  throw new Error(`Unsupported file type: ${fileType}. Only PDF and DOCX are supported.`);
}

/**
 * Backwards-compatible text-only entry point. Prefer `extractResumeContent`
 * when the caller also needs the discovered hyperlinks.
 */
export async function extractResumeText(
  buffer: Buffer,
  fileType: "pdf" | "docx"
): Promise<string> {
  const { text } = await extractResumeContent(buffer, fileType);
  return text;
}

/** Matches absolute (http/https/www) and bare-domain URLs inside visible text. */
const URL_PATTERN =
  /(?<![\w@])(?:(?:https?:\/\/|www\.)[^\s<>()"'`]+|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.(?:com|net|org|io|dev|me|app|ai|co|xyz|tech|gg|sh|id|info|site|online|page|live|link|store|blog)(?:\/[^\s<>()"'`]*)?)/gi;

/** Pulls URL-like substrings out of plain text (trailing punctuation stripped). */
export function extractUrlsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(URL_PATTERN) ?? [];
  return matches.map((m) => m.replace(/[.,;:)\]}]+$/, ""));
}

/**
 * Normalises a candidate URL. Bare domains get an https:// prefix and invalid
 * or non-http(s) values are dropped (""). This is what kills truncated junk
 * such as "clokdata-yb" that a model may otherwise persist as a website URL.
 */
export function normaliseUrl(value: string | null | undefined): string {
  let v = (value ?? "").trim().replace(/[.,;:)\]}]+$/, "");
  if (!v) return "";
  if (!/^https?:\/\//i.test(v)) {
    if (v.toLowerCase().startsWith("www.") || /^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(v)) {
      v = `https://${v}`;
    } else {
      return "";
    }
  }
  try {
    const parsed = new URL(v);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname.includes(".")) return "";
    return v;
  } catch {
    return "";
  }
}

/** Validates, normalises, de-duplicates and merges multiple URL groups. */
function mergeLinks(...groups: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const group of groups) {
    for (const raw of group) {
      const url = normaliseUrl(raw);
      if (!url) continue;
      const key = url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(url);
    }
  }
  return out;
}

/** Lowercased alphanumeric tokens (length >= 3) gathered from any mix of strings / arrays. */
function tokenize(...values: unknown[]): Set<string> {
  const tokens = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== "string") return;
    for (const token of value.toLowerCase().split(/[^a-z0-9]+/)) {
      if (token.length >= 3) tokens.add(token);
    }
  };
  for (const value of values) {
    if (Array.isArray(value)) value.forEach(add);
    else add(value);
  }
  return tokens;
}

/** Best unused link whose host + path overlap `tokens` the most (null when nothing matches). */
function bestLink(
  links: string[],
  used: Set<string>,
  tokens: Set<string>,
  accept: (url: string) => boolean
): string | null {
  let best: string | null = null;
  let bestScore = 0;
  for (const link of links) {
    if (used.has(link) || !accept(link)) continue;
    const haystack = link.toLowerCase();
    let score = 0;
    for (const token of tokens) if (haystack.includes(token)) score++;
    if (score > bestScore) {
      bestScore = score;
      best = link;
    }
  }
  return bestScore > 0 ? best : null;
}

const isRepoLink = (url: string) => /^https?:\/\/(www\.)?github\.com\/[^/]+\/[^/]+/i.test(url);
const isGithubRoot = (url: string) => /^https?:\/\/(www\.)?github\.com\/[^/]+\/?$/i.test(url);
const isLinkedinRoot = (url: string) => /^https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[^/]+\/?$/i.test(url);
/** Known certificate / course providers and LinkedIn credential deep links. */
const isCredentialLink = (url: string) =>
  /(coursera|credly|udemy|edx|udacity|datacamp|simplilearn|greatlearning|nptel|hackerrank|freecodecamp|pluralsight)\./i.test(
    url
  ) || /linkedin\.com\/.*(details\/certifications|overlay\/certifications)/i.test(url);

/**
 * Deterministically attaches the real detected hyperlinks to any project,
 * certification or profile link the model left blank.
 *
 * Resume text almost always shows a label ("Live Demo", "GitHub",
 * "[Credential]") instead of the URL — the address only exists in the PDF
 * annotation layer / DOCX relationships. Passing those links to the model
 * usually works, but this pass guarantees nothing is silently dropped.
 * Only blank fields are filled, so a value the model already produced is kept.
 */
export function reconcileLinks(payload: unknown, links: string[]): void {
  if (typeof payload !== "object" || payload === null) return;
  if (!Array.isArray(links) || links.length === 0) return;

  const obj = payload as Record<string, unknown>;
  const used = new Set<string>();
  const isBlank = (value: unknown) => normaliseUrl(typeof value === "string" ? value : "") === "";

  if (Array.isArray(obj.projects)) {
    for (const entry of obj.projects) {
      if (typeof entry !== "object" || entry === null) continue;
      const project = entry as Record<string, unknown>;
      const tokens = tokenize(project.title, project.description, project.technologies);
      if (tokens.size === 0) continue;

      if (isBlank(project.github_url)) {
        const repo = bestLink(links, used, tokens, isRepoLink);
        if (repo) {
          project.github_url = repo;
          used.add(repo);
        }
      }
      if (isBlank(project.url)) {
        // A project's live link is any detected link that is not a repository.
        const demo = bestLink(links, used, tokens, (url) => !isRepoLink(url));
        if (demo) {
          project.url = demo;
          used.add(demo);
        }
      }
    }
  }

  if (Array.isArray(obj.certifications)) {
    const stillBlank: Record<string, unknown>[] = [];
    for (const entry of obj.certifications) {
      if (typeof entry !== "object" || entry === null) continue;
      const cert = entry as Record<string, unknown>;
      if (!isBlank(cert.credential_url)) continue;
      const tokens = tokenize(cert.name, cert.issuer);
      // A credential URL only ever lives on a known course/cert provider
      // (Udemy, Coursera, LinkedIn credentials…). Restricting the candidate
      // set here stops a project's live/portfolio URL from being grabbed just
      // because the cert name shares a token (e.g. "Data" inside "cloakdata").
      const hit = tokens.size > 0 ? bestLink(links, used, tokens, isCredentialLink) : null;
      if (hit) {
        cert.credential_url = hit;
        used.add(hit);
      } else {
        stillBlank.push(cert);
      }
    }

    // Resumes list certifications in the same order as their links, so when the
    // remaining credential links and the still-blank entries line up one-to-one,
    // pair them positionally (title/issuer carry no usable link tokens).
    const remaining = links.filter((url) => !used.has(url) && isCredentialLink(url));
    if (stillBlank.length > 0 && stillBlank.length === remaining.length) {
      stillBlank.forEach((cert, index) => {
        cert.credential_url = remaining[index];
        used.add(remaining[index]);
      });
    }
  }

  if (typeof obj.profile === "object" && obj.profile !== null) {
    const profile = obj.profile as Record<string, unknown>;
    const roots: Array<[string, (url: string) => boolean]> = [
      ["github_url", isGithubRoot],
      ["linkedin_url", isLinkedinRoot],
    ];
    for (const [key, accept] of roots) {
      if (!isBlank(profile[key])) continue;
      const hit = links.find((link) => !used.has(link) && accept(link));
      if (!hit) continue;
      profile[key] = hit;
      used.add(hit);
    }
  }
}

const MONTH_NAMES =
  "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*";
const SEASON_NAMES = "(?:spring|summer|fall|autumn|winter)";
/** A single date endpoint: month+year, season+year, 4-digit year, or numeric MM/YYYY. */
const DATE_TOKEN = `(?:(?:${MONTH_NAMES}\\.?\\s+|${SEASON_NAMES}\\s+)?\\d{4}|(?:0?[1-9]|1[0-2])[/-]\\d{4})`;
const PRESENT_WORDS = "(?:present|current|now|ongoing|till\\s+date|to\\s+date)";
const DATE_RANGE_SOURCE = `(${DATE_TOKEN})\\s*(?:[-\\u2013\\u2014]|to)\\s*(${DATE_TOKEN}|${PRESENT_WORDS})`;

const SEASON_MONTHS: Record<string, string> = {
  spring: "Mar",
  summer: "Jun",
  fall: "Sep",
  autumn: "Sep",
  winter: "Dec",
};

/** Maps a season (Summer 2024 → Jun 2024) to a concrete month; other tokens pass through. */
function normaliseDateToken(raw: string): string {
  const v = raw.trim().replace(/\.$/, "");
  const season = v.match(/^(spring|summer|fall|autumn|winter)\s+(\d{4})$/i);
  if (season) return `${SEASON_MONTHS[season[1].toLowerCase()]} ${season[2]}`;
  return v;
}

interface ExtractedDateRange {
  start: string;
  end: string;
  isCurrent: boolean;
  context: string;
}

/** Finds every "<date> - <date|Present>" range with a window of surrounding text. */
function extractDateRanges(text: string): ExtractedDateRange[] {
  if (!text) return [];
  const re = new RegExp(DATE_RANGE_SOURCE, "gi");
  const out: ExtractedDateRange[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index === re.lastIndex) re.lastIndex++;
    const isCurrent = new RegExp(`^${PRESENT_WORDS}$`, "i").test(m[2].trim());
    out.push({
      start: normaliseDateToken(m[1]),
      end: isCurrent ? "Present" : normaliseDateToken(m[2]),
      isCurrent,
      context: text
        .slice(Math.max(0, m.index - 180), m.index + m[0].length + 60)
        .toLowerCase(),
    });
  }
  return out;
}

function applyDateRange(entry: Record<string, unknown>, range: ExtractedDateRange): void {
  if (!String(entry.start_date ?? "").trim()) entry.start_date = range.start;
  if (!String(entry.end_date ?? "").trim()) entry.end_date = range.end;
  if (range.isCurrent) entry.is_current = true;
}

/**
 * Fills blank start/end dates on experiences and educations from real date ranges
 * found in the resume text. Gemini occasionally drops (or reformats) a range that
 * is plainly visible, so this deterministic pass guarantees an internship/job that
 * shows "Jan 2021 – May 2025" on the page never comes back as "missing" dates.
 * Ranges are matched to entries by surrounding-text overlap, then — like
 * `reconcileLinks` — paired positionally when the counts line up.
 */
export function reconcileDates(payload: unknown, resumeText: string): void {
  if (typeof payload !== "object" || payload === null) return;
  if (!resumeText || !resumeText.trim()) return;

  const ranges = extractDateRanges(resumeText);
  if (ranges.length === 0) return;

  const obj = payload as Record<string, unknown>;
  const sections: Array<[unknown, (e: Record<string, unknown>) => Set<string>]> = [
    [obj.experiences, (e) => tokenize(e.company, e.title)],
    [obj.educations, (e) => tokenize(e.institution, e.degree, e.field_of_study)],
  ];

  for (const [list, tokensFor] of sections) {
    if (!Array.isArray(list)) continue;
    const used = new Set<number>();
    const pending: Array<{ entry: Record<string, unknown>; tokens: Set<string> }> = [];

    for (const raw of list) {
      if (typeof raw !== "object" || raw === null) continue;
      const entry = raw as Record<string, unknown>;
      if (String(entry.start_date ?? "").trim()) continue;
      pending.push({ entry, tokens: tokensFor(entry) });
    }
    if (pending.length === 0) continue;

    for (const p of pending) {
      let best = -1;
      let bestScore = 0;
      ranges.forEach((r, i) => {
        if (used.has(i)) return;
        let score = 0;
        for (const t of p.tokens) if (r.context.includes(t)) score++;
        if (score > bestScore) {
          bestScore = score;
          best = i;
        }
      });
      if (best >= 0) {
        applyDateRange(p.entry, ranges[best]);
        used.add(best);
      }
    }

    const stillPending = pending.filter((p) => !String(p.entry.start_date ?? "").trim());
    const remaining = ranges.map((_, i) => i).filter((i) => !used.has(i));
    if (stillPending.length > 0 && stillPending.length === remaining.length) {
      stillPending.forEach((p, idx) => {
        applyDateRange(p.entry, ranges[remaining[idx]]);
        used.add(remaining[idx]);
      });
    }
  }
}

/**
 * JSON schema string used in the Gemini system instruction.
 * Explicitly typed as a JSON Schema-like format to enforce strict JSON output mode.
 */
const SYSTEM_PROMPT = `You are an expert AI Resume Parsing assistant for JobBuddy.
Analyze the provided resume text thoroughly and extract ALL information into a structured JSON object.

STRICT RULES:
1. Extract with high accuracy. Do NOT fabricate or guess facts not present in the text.
2. Every string field that has no data must be an empty string "", never null or undefined.
3. Every array field that has no data must be an empty array [], never null or undefined.
4. For profile object, extract: full_name, email, phone, location, github_url, linkedin_url, website_url, and a professional summary paragraph.
5. For skills array: each entry has "name" (non-empty string, the skill name) and "category" (e.g. "Languages", "Frontend", "Backend", "DevOps", "Databases", "Tools", "Soft Skills").
6. For experiences array: each entry has company (non-empty), title (non-empty), location, start_date, end_date, is_current, description, and responsibilities (array of individual bullet point strings). DATES ARE MANDATORY AND OFTEN VISIBLE: resumes almost always print a date range right next to (or under) each role, e.g. "Jan 2021 – May 2025", "2020 - Present" or "06/2022 - 05/2024". Read that range and copy BOTH endpoints. Every entry that shows an end date also shows a start date — never return an entry with an end_date but an empty start_date. Use "Present" only for a still-ongoing role (is_current = true). Keep the month+year exactly as written (do not abbreviate or expand the month style used elsewhere).
7. For educations array: each entry has institution (non-empty), degree, field_of_study, start_date, end_date, gpa.
8. For projects array: each entry has title (non-empty), description, url, github_url, and technologies (array of technology name strings).
9. For certifications array: each entry has name (non-empty), issuer, issue_date, expiration_date, credential_url.
10. URL FIELDS (profile.website_url, profile.github_url, profile.linkedin_url, projects[].url, projects[].github_url, certifications[].credential_url): copy them EXACTLY as they appear. When a "DETECTED HYPERLINKS" list is supplied below, match each link to the correct entry by context (project name, issuer, repository name) and use it verbatim. NEVER invent, guess, shorten, or truncate a URL, and never reuse one entry's URL for a different entry or as the personal website.
11. If a URL cannot be determined with confidence for an entry, leave it as an empty string "".

OUTPUT FORMAT: Return ONLY a single valid JSON object. No markdown, no code fences, no extra commentary.
{
  "profile": {
    "full_name": "",
    "email": "",
    "phone": "",
    "location": "",
    "github_url": "",
    "linkedin_url": "",
    "website_url": "",
    "summary": ""
  },
  "skills": [{ "name": "", "category": "" }],
  "experiences": [{
    "company": "", "title": "", "location": "",
    "start_date": "", "end_date": "", "is_current": false,
    "description": "", "responsibilities": []
  }],
  "educations": [{
    "institution": "", "degree": "", "field_of_study": "",
    "start_date": "", "end_date": "", "gpa": ""
  }],
  "projects": [{ "title": "", "description": "", "url": "", "github_url": "", "technologies": [] }],
  "certifications": [{ "name": "", "issuer": "", "issue_date": "", "expiration_date": "", "credential_url": "" }]
}`;

/**
 * Normalises a raw Gemini JSON payload before Zod validation.
 * Handles field name variants (e.g. Gemini occasionally maps
 * responsibilities → highlights, title → position, etc.).
 */
function normaliseResumePayload(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;

  const obj = raw as Record<string, unknown>;

  // Coerce top-level summary → profile.summary if Gemini puts it at root
  if (typeof obj.summary === "string" && typeof obj.profile === "object" && obj.profile !== null) {
    const profile = obj.profile as Record<string, unknown>;
    if (!profile.summary) {
      profile.summary = obj.summary;
    }
    delete obj.summary;
  }

  // Normalise experiences array field name variants
  if (Array.isArray(obj.experiences)) {
    obj.experiences = obj.experiences.map((exp: unknown) => {
      if (typeof exp !== "object" || exp === null) return exp;
      const e = exp as Record<string, unknown>;
      // "position" → "title"
      if (!e.title && e.position) { e.title = e.position; delete e.position; }
      // "highlights" → "responsibilities"
      if (!e.responsibilities && e.highlights) { e.responsibilities = e.highlights; delete e.highlights; }
      // "bullets" → "responsibilities"
      if (!e.responsibilities && e.bullets) { e.responsibilities = e.bullets; delete e.bullets; }
      // ensure arrays
      if (!Array.isArray(e.responsibilities)) e.responsibilities = [];
      // ensure booleans
      if (typeof e.is_current !== "boolean") {
        e.is_current = String(e.end_date ?? "").toLowerCase().includes("present") ||
          String(e.end_date ?? "").toLowerCase().includes("current");
      }
      // Coerce all string fields to string
      for (const key of ["company", "title", "location", "start_date", "end_date", "description"]) {
        if (typeof e[key] !== "string") e[key] = "";
      }
      return e;
    });
  }

  // Normalise projects array
  if (Array.isArray(obj.projects)) {
    obj.projects = obj.projects.map((proj: unknown) => {
      if (typeof proj !== "object" || proj === null) return proj;
      const p = proj as Record<string, unknown>;
      // "name" → "title"
      if (!p.title && p.name) { p.title = p.name; delete p.name; }
      if (!Array.isArray(p.technologies)) p.technologies = [];
      for (const key of ["title", "description"]) {
        if (typeof p[key] !== "string") p[key] = "";
      }
      p.url = normaliseUrl(typeof p.url === "string" ? p.url : "");
      p.github_url = normaliseUrl(typeof p.github_url === "string" ? p.github_url : "");
      return p;
    });
  }

  // Normalise skills — filter out entries with empty names
  if (Array.isArray(obj.skills)) {
    obj.skills = obj.skills
      .map((s: unknown) => {
        if (typeof s !== "object" || s === null) return null;
        const sk = s as Record<string, unknown>;
        if (typeof sk.name !== "string" || sk.name.trim().length === 0) return null;
        if (typeof sk.category !== "string" || sk.category.trim().length === 0) {
          sk.category = "General";
        }
        return sk;
      })
      .filter(Boolean);
  }

  // Normalise educations
  if (Array.isArray(obj.educations)) {
    obj.educations = obj.educations.map((ed: unknown) => {
      if (typeof ed !== "object" || ed === null) return ed;
      const e = ed as Record<string, unknown>;
      for (const key of ["institution", "degree", "field_of_study", "start_date", "end_date", "gpa"]) {
        if (typeof e[key] !== "string") e[key] = "";
      }
      return e;
    });
  }

  // Normalise certifications
  if (Array.isArray(obj.certifications)) {
    obj.certifications = obj.certifications.map((c: unknown) => {
      if (typeof c !== "object" || c === null) return c;
      const cert = c as Record<string, unknown>;
      for (const key of ["name", "issuer", "issue_date", "expiration_date"]) {
        if (typeof cert[key] !== "string") cert[key] = "";
      }
      cert.credential_url = normaliseUrl(
        typeof cert.credential_url === "string" ? cert.credential_url : ""
      );
      return cert;
    });
  }

  // Ensure profile fields are all strings
  if (typeof obj.profile === "object" && obj.profile !== null) {
    const profile = obj.profile as Record<string, unknown>;
    for (const key of ["full_name", "email", "phone", "location", "summary"]) {
      if (typeof profile[key] !== "string") profile[key] = "";
    }
    for (const key of ["github_url", "linkedin_url", "website_url"]) {
      profile[key] = normaliseUrl(
        typeof profile[key] === "string" ? (profile[key] as string) : ""
      );
    }
  }

  return obj;
}

/**
 * Parses resume text using Google Gemini AI with multi-key rotation and model failover.
 * Uses strict JSON mode (responseMimeType: application/json) and normalises
 * the payload before Zod validation to handle common model output variations.
 */
export async function parseResumeWithGemini(
  resumeText: string,
  detectedLinks: string[] = []
): Promise<ParsedResumeData> {
  // Pre-flight guard: don't hit the AI with empty text
  if (!resumeText || resumeText.trim().length === 0) {
    throw new Error("Resume text is empty. Text extraction must have failed before reaching the AI parser.");
  }

  // Hyperlinks found via PDF annotations / inline URLs. Giving the model the
  // real list lets it match URLs to the right entry instead of guessing.
  const linksBlock =
    detectedLinks.length > 0
      ? `\n\nDETECTED HYPERLINKS (real clickable URLs found in the document — match each to the correct project or certification and use it verbatim; never invent or truncate):\n${detectedLinks
          .map((u, i) => `${i + 1}. ${u}`)
          .join("\n")}`
      : "";

  const keys = getGeminiApiKeys();
  const models = getGeminiCandidateModels();

  let lastError: Error | null = null;
  const diagnostics: string[] = [];

  // Try each configured API key
  for (let keyIdx = 0; keyIdx < keys.length; keyIdx++) {
    const key = keys[keyIdx];
    const client = createGeminiClient(key);

    // Try each candidate model
    for (let modelIdx = 0; modelIdx < models.length; modelIdx++) {
      const model = models[modelIdx];

      try {
        const response = await client.models.generateContent({
          model,
          contents: `RESUME TEXT:\n"""\n${resumeText}\n"""${linksBlock}`,
          config: {
            systemInstruction: SYSTEM_PROMPT,
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        });

        const rawOutput = (response.text ?? "").trim();

        if (!rawOutput) {
          throw new Error("Gemini returned an empty response body.");
        }

        // Strip any accidental markdown fences Gemini may add despite JSON mode
        const cleaned = rawOutput
          .replace(/^```json\s*/i, "")
          .replace(/^```\s*/i, "")
          .replace(/\s*```$/i, "")
          .trim();

        let jsonResult: unknown;
        try {
          jsonResult = JSON.parse(cleaned);
        } catch {
          throw new Error(`Gemini response is not valid JSON: ${cleaned.slice(0, 200)}`);
        }

        // Normalise field variants before Zod validation
        const normalised = normaliseResumePayload(jsonResult);

        // Guarantee detected hyperlinks are never dropped: fill any link field
        // the model left blank from the real PDF/DOCX link list.
        reconcileLinks(normalised, detectedLinks);

        // Guarantee visible date ranges are never dropped: fill any blank
        // experience/education date the model missed from the resume text.
        reconcileDates(normalised, resumeText);

        const parsed = ParsedResumeSchema.safeParse(normalised);
        if (!parsed.success) {
          const issues = parsed.error.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; ");
          throw new Error(`Resume schema validation failed: ${issues}`);
        }

        return parsed.data;
      } catch (err: unknown) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        lastError = err instanceof Error ? err : new Error(rawMsg);
        diagnostics.push(`[key${keyIdx + 1}/${model}]: ${rawMsg.slice(0, 120)}`);
        // Instant failover to next model/key — no artificial delay
        continue;
      }
    }
  }

  // Construct a clear, actionable error message from diagnostics
  const errMsg = lastError?.message || "";
  const diagSummary = diagnostics.join(" | ");

  if (errMsg.includes("503") || errMsg.includes("high demand") || errMsg.includes("UNAVAILABLE") || errMsg.includes("overloaded")) {
    throw new Error(
      "Gemini AI servers are temporarily overloaded. We tried all fallback keys and models. Please wait 30 seconds and try again."
    );
  }
  if (errMsg.includes("429") || errMsg.includes("quota") || errMsg.includes("RESOURCE_EXHAUSTED")) {
    throw new Error(
      "API rate limit reached. Please wait a moment and try again."
    );
  }
  if (errMsg.includes("schema validation failed")) {
    throw new Error(
      `AI returned data in an unexpected format. Diagnostics: ${diagSummary}`
    );
  }

  throw new Error(`AI resume parsing failed after all retries. Diagnostics: ${diagSummary}`);
}
