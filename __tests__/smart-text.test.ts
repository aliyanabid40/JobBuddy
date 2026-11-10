import { middleEllipsis, shortenJobTitle, summarizeLocations } from "@/lib/text/smartText";

describe("smart text utilities", () => {
  it("removes a long place and work-mode tail from the Textify title", () => {
    expect(shortenJobTitle(
      "AI / ML & Backend Systems Intern at Textify • New York City • San Francisco • San Francisco Bay Area • Remote (Work from Home)",
      "Textify"
    )).toBe("AI / ML & Backend Systems Intern");
  });

  it("removes a trailing company when it is displayed separately", () => {
    expect(shortenJobTitle("Product Designer at Acme", "Acme")).toBe("Product Designer");
  });

  it("removes bracketed job identifiers and collapses whitespace", () => {
    expect(shortenJobTitle("  Senior Engineer [REQ-1234]   ")).toBe("Senior Engineer");
  });

  it("keeps the role under the 60-character target", () => {
    expect(shortenJobTitle("Senior Distributed Systems Platform Engineer for Cloud Infrastructure").length).toBeLessThanOrEqual(60);
  });

  it("strips trailing separators and spaces from scraped titles", () => {
    expect(shortenJobTitle("Applied Scientist Intern -")).toBe("Applied Scientist Intern");
    expect(shortenJobTitle("Applied Scientist Intern |")).toBe("Applied Scientist Intern");
    expect(shortenJobTitle("Applied Scientist Intern •")).toBe("Applied Scientist Intern");
    expect(shortenJobTitle("Applied Scientist Intern –")).toBe("Applied Scientist Intern");
    expect(shortenJobTitle("  Applied Scientist Intern -   ")).toBe("Applied Scientist Intern");
  });

  it("keeps internal separators while trimming only the trailing one", () => {
    expect(shortenJobTitle("Applied Scientist Intern - NLP -")).toBe("Applied Scientist Intern • NLP");
  });

  it("summarizes unique places and exposes work mode separately", () => {
    expect(summarizeLocations([
      "New York City", "San Francisco", "Austin", "Remote",
    ])).toEqual({ locations: "New York City, San Francisco +1", workMode: "Remote" });
  });

  it("middle-ellipsizes email and URL-like text within the limit", () => {
    expect(middleEllipsis("alexandra.verylong@examplecompany.com", 18)).toHaveLength(18);
    expect(middleEllipsis("https://example.com/a/very/long/path", 16)).toBe("https://…ng/path");
  });

  it("leaves short text unchanged and handles a one-character limit", () => {
    expect(middleEllipsis("short", 8)).toBe("short");
    expect(middleEllipsis("long", 1)).toBe("…");
  });
});
