/**
 * @file lib/jobs/geocode.ts
 * On-demand geocoding for a job's location.
 *
 * Two-step, hallucination-free strategy:
 *   1. Gemini is used ONLY to turn `company + location` into a clean,
 *      searchable address string. Gemini is never asked for coordinates.
 *   2. That clean address is resolved to real lat/lng through the free
 *      OpenStreetMap Nominatim API.
 *
 * Nominatim's usage policy requires a descriptive User-Agent and at most
 * 1 request/second — both are enforced here.
 */

import {
  createGeminiClient,
  getGeminiApiKeys,
  getGeminiCandidateModels,
} from "@/lib/ai/gemini";

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const NOMINATIM_USER_AGENT = "JobBuddy/1.0 (job location lookup)";
/** Nominatim allows a maximum of 1 request per second. */
const NOMINATIM_MIN_INTERVAL_MS = 1000;

export interface GeocodeResult {
  lat: number;
  lng: number;
}

let lastNominatimRequestAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Serialises Nominatim calls so a burst of clicks cannot breach the rate limit. */
async function throttleNominatim(): Promise<void> {
  const elapsed = Date.now() - lastNominatimRequestAt;
  if (elapsed < NOMINATIM_MIN_INTERVAL_MS) {
    await sleep(NOMINATIM_MIN_INTERVAL_MS - elapsed);
  }
  lastNominatimRequestAt = Date.now();
}

function stripCodeFence(text: string): string {
  return text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
}

/**
 * Step A — Ask Gemini to produce a clean, searchable address string.
 * Falls back to a naive "company, location" join when Gemini is unavailable
 * or returns nothing usable.
 */
async function cleanAddressWithGemini(
  company: string,
  location: string,
  title: string
): Promise<string> {
  const rawCompany = (company ?? "").trim();
  const rawLocation = (location ?? "").trim();
  const rawTitle = (title ?? "").trim();

  const fallback = [rawLocation, rawCompany].filter(Boolean).join(", ");

  // Only give up when there is no text at all to reason about.
  if (!rawCompany && !rawLocation && !rawTitle) return "";

  let keys: string[] = [];
  try {
    keys = getGeminiApiKeys();
  } catch {
    return fallback;
  }

  const models = getGeminiCandidateModels();
  const prompt = `Convert the following job posting details into a single clean, searchable geographic address string suitable for a map geocoding service.

Rules:
- Return ONLY a physical address / place string (city, region, country) when one exists.
- The location may be embedded in the title or company text (e.g. a trailing "- Berlin" or "• Islamabad"). Extract it.
- Ignore remote-only markers like "Remote", "Anywhere", "Worldwide", "Flexible", "Work From Home".
- Do NOT invent a city or country that is not implied by the input.
- If no physical location can be derived, return an empty string.

Return strictly valid JSON matching: { "address": "string" }

Title: ${rawTitle || "(unknown)"}
Company: ${rawCompany || "(unknown)"}
Location: ${rawLocation || "(unknown)"}`;

  for (const apiKey of keys) {
    const client = createGeminiClient(apiKey);
    for (const model of models) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await client.models.generateContent({
            model,
            contents: prompt,
            config: { temperature: 0, responseMimeType: "application/json" },
          });

          const text = (response.text ?? "").trim();
          if (!text) throw new Error("Empty Gemini response");

          const parsed = JSON.parse(stripCodeFence(text)) as { address?: unknown };
          const address =
            typeof parsed.address === "string" ? parsed.address.trim() : "";
          return address;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const rateLimited = /429|resource_exhausted|rate.?limit|quota/i.test(message);
          if (attempt === 0 && rateLimited) {
            await sleep(1200);
            continue;
          }
          break;
        }
      }
    }
  }

  return fallback;
}

/**
 * Step B — Resolve a clean address to real coordinates via Nominatim.
 * Returns null when the address is empty or nothing is found.
 */
async function queryNominatim(address: string): Promise<GeocodeResult | null> {
  const query = address.trim();
  if (!query) return null;

  await throttleNominatim();

  const url = `${NOMINATIM_URL}?format=json&limit=1&q=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": NOMINATIM_USER_AGENT,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;

    const data = (await res.json()) as Array<{ lat?: string; lon?: string }>;
    if (!Array.isArray(data) || data.length === 0) return null;

    const lat = Number.parseFloat(data[0]?.lat ?? "");
    const lng = Number.parseFloat(data[0]?.lon ?? "");
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    return { lat, lng };
  } catch (err) {
    console.error("[lib/jobs/geocode] Nominatim error:", err);
    return null;
  }
}

/**
 * Resolve a job's company + location (with the job title as extra context) to
 * real coordinates.
 *
 * @returns `{ lat, lng }` when a physical location is found, otherwise `null`
 *          (remote roles and unresolvable locations both yield `null`).
 */
export async function geocodeJobLocation(
  company: string,
  location: string,
  title = ""
): Promise<GeocodeResult | null> {
  const cleanAddress = await cleanAddressWithGemini(company, location, title);
  if (!cleanAddress) return null;
  return queryNominatim(cleanAddress);
}
