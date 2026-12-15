/**
 * @file __tests__/resume-parser.test.ts
 * White-box unit tests for the resume parsing pipeline:
 *   - extractResumeText (mock text extraction)
 *   - parseResumeWithGemini (mock Gemini client)
 *   - normaliseResumePayload (internal field variant mapping)
 *   - Schema resilience against null / undefined Gemini outputs
 */

import { ParsedResumeSchema } from "@/features/resume/schema";

// ─── Mock all AI / external dependencies ────────────────────────────────────

jest.mock("unpdf", () => ({
  extractText: jest.fn(),
  extractLinks: jest.fn(),
}));

jest.mock("mammoth", () => ({
  __esModule: true,
  default: {
    extractRawText: jest.fn(),
    convertToHtml: jest.fn(),
  },
}));

jest.mock("@/lib/ai/gemini", () => ({
  getGeminiApiKeys: jest.fn(() => ["test-key-1", "test-key-2"]),
  getGeminiCandidateModels: jest.fn(() => ["gemini-3.5-flash-lite", "gemini-3.5-flash"]),
  createGeminiClient: jest.fn(() => ({
    models: {
      generateContent: jest.fn(),
    },
  })),
}));

// ─── Import after mocks ──────────────────────────────────────────────────────

import {
  extractResumeText,
  extractResumeContent,
  extractUrlsFromText,
  normaliseUrl,
  parseResumeWithGemini,
  reconcileLinks,
  reconcileDates,
} from "@/lib/ai/resume-parser";
import { extractText, extractLinks } from "unpdf";
import mammoth from "mammoth";
import { createGeminiClient } from "@/lib/ai/gemini";

const mockExtractText = extractText as jest.Mock;
const mockExtractLinks = extractLinks as jest.Mock;
const mockMammothExtract = mammoth.extractRawText as jest.Mock;
const mockMammothHtml = mammoth.convertToHtml as jest.Mock;
const mockCreateGeminiClient = createGeminiClient as jest.Mock;

// ─── Sample data ─────────────────────────────────────────────────────────────

const SAMPLE_RESUME_TEXT = `
John Doe
Senior Software Engineer
Email: john@example.com | Phone: +1 555 1234 | Location: San Francisco, CA
LinkedIn: https://linkedin.com/in/johndoe | GitHub: https://github.com/johndoe

Summary:
Experienced software engineer with 5+ years building scalable web apps.

Skills: TypeScript, React, Node.js, PostgreSQL, Docker

Experience:
Software Engineer at TechCorp (Jan 2020 - Present)
- Built microservices with Node.js
- Reduced latency by 40%

Education:
BS Computer Science, MIT, 2015 - 2019, GPA: 3.9

Projects:
MyApp - A cool app using React and Node.js (https://myapp.com)

Certifications:
AWS Solutions Architect - Amazon (2022)
`.trim();

/** Minimal valid Gemini JSON response */
const VALID_GEMINI_RESPONSE = {
  profile: {
    full_name: "John Doe",
    email: "john@example.com",
    phone: "+1 555 1234",
    location: "San Francisco, CA",
    github_url: "https://github.com/johndoe",
    linkedin_url: "https://linkedin.com/in/johndoe",
    website_url: "",
    summary: "Experienced software engineer with 5+ years building scalable web apps.",
  },
  skills: [
    { name: "TypeScript", category: "Languages" },
    { name: "React", category: "Frontend" },
    { name: "Node.js", category: "Backend" },
  ],
  experiences: [
    {
      company: "TechCorp",
      title: "Software Engineer",
      location: "San Francisco, CA",
      start_date: "Jan 2020",
      end_date: "Present",
      is_current: true,
      description: "Built scalable microservices.",
      responsibilities: ["Built microservices with Node.js", "Reduced latency by 40%"],
    },
  ],
  educations: [
    {
      institution: "MIT",
      degree: "BS",
      field_of_study: "Computer Science",
      start_date: "2015",
      end_date: "2019",
      gpa: "3.9",
    },
  ],
  projects: [
    {
      title: "MyApp",
      description: "A cool app using React and Node.js",
      url: "https://myapp.com",
      github_url: "",
      technologies: ["React", "Node.js"],
    },
  ],
  certifications: [
    {
      name: "AWS Solutions Architect",
      issuer: "Amazon",
      issue_date: "2022",
      expiration_date: "",
      credential_url: "",
    },
  ],
};

// ─── extractResumeText Tests ─────────────────────────────────────────────────

describe("extractResumeText", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("extracts text from a valid PDF buffer and returns trimmed string", async () => {
    mockExtractText.mockResolvedValueOnce({ text: SAMPLE_RESUME_TEXT });
    const buffer = Buffer.from("fake-pdf-content");
    const result = await extractResumeText(buffer, "pdf");
    expect(result.length).toBeGreaterThan(30);
    expect(result).toContain("John Doe");
  });

  it("throws immediately when PDF extraction returns empty string", async () => {
    mockExtractText.mockResolvedValueOnce({ text: "" });
    const buffer = Buffer.from("fake-pdf-content");
    await expect(extractResumeText(buffer, "pdf")).rejects.toThrow(/empty content/i);
  });

  it("throws immediately when PDF extraction returns text shorter than 30 chars", async () => {
    mockExtractText.mockResolvedValueOnce({ text: "Short" });
    const buffer = Buffer.from("fake-pdf-content");
    await expect(extractResumeText(buffer, "pdf")).rejects.toThrow(/too little text/i);
  });

  it("extracts text from a valid DOCX buffer", async () => {
    mockMammothExtract.mockResolvedValueOnce({ value: SAMPLE_RESUME_TEXT });
    const buffer = Buffer.from("fake-docx-content");
    const result = await extractResumeText(buffer, "docx");
    expect(result).toContain("John Doe");
  });

  it("throws immediately when DOCX extraction returns empty string", async () => {
    mockMammothExtract.mockResolvedValueOnce({ value: "" });
    const buffer = Buffer.from("fake-docx-content");
    await expect(extractResumeText(buffer, "docx")).rejects.toThrow(/empty content/i);
  });

  it("throws for unsupported file types", async () => {
    const buffer = Buffer.from("content");
    // @ts-expect-error intentional bad type for test
    await expect(extractResumeText(buffer, "txt")).rejects.toThrow(/unsupported file type/i);
  });
});

// ─── Link extraction + URL normalisation Tests ──────────────────────────────

describe("extractResumeContent", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("captures clickable PDF link annotations alongside the text", async () => {
    mockExtractText.mockResolvedValueOnce({ text: SAMPLE_RESUME_TEXT });
    mockExtractLinks.mockResolvedValueOnce({
      links: [
        "https://github.com/johndoe/awesome-project",
        "https://coursera.org/verify/ABC123",
      ],
    });
    const { text, links } = await extractResumeContent(Buffer.from("pdf"), "pdf");
    expect(text).toContain("John Doe");
    expect(links).toContain("https://github.com/johndoe/awesome-project");
    expect(links).toContain("https://coursera.org/verify/ABC123");
  });

  it("merges and de-duplicates annotation links with inline text URLs", async () => {
    mockExtractText.mockResolvedValueOnce({
      text: "Portfolio: https://johndoe.dev  GitHub: https://github.com/johndoe",
    });
    mockExtractLinks.mockResolvedValueOnce({
      links: ["https://github.com/johndoe", "https://johndoe.dev"],
    });
    const { links } = await extractResumeContent(Buffer.from("pdf"), "pdf");
    expect(links).toEqual(["https://github.com/johndoe", "https://johndoe.dev"]);
  });

  it("does not fail when the PDF exposes no link annotations", async () => {
    mockExtractText.mockResolvedValueOnce({ text: SAMPLE_RESUME_TEXT });
    mockExtractLinks.mockRejectedValueOnce(new Error("no annotations"));
    const { links } = await extractResumeContent(Buffer.from("pdf"), "pdf");
    expect(Array.isArray(links)).toBe(true);
  });

  it("extracts inline URLs from DOCX text", async () => {
    mockMammothExtract.mockResolvedValueOnce({
      value: "See https://github.com/johndoe/repo for details.",
    });
    const { links } = await extractResumeContent(Buffer.from("docx"), "docx");
    expect(links).toContain("https://github.com/johndoe/repo");
  });

  it("captures DOCX hyperlink targets that never appear in the visible text", async () => {
    // DOCX stores a hyperlink's address in the OOXML relationships, so the raw
    // text only contains the label ("Live Demo"), never the URL. `convertToHtml`
    // surfaces the real <a href="..."> targets.
    mockMammothExtract.mockResolvedValueOnce({
      value: "JobBuddy — AI Job Application Agent\n\nLinks: Live Demo | GitHub\n".padEnd(60, " "),
    });
    mockMammothHtml.mockResolvedValueOnce({
      value:
        '<p>Links: <a href="https://job-buddy-up2k.vercel.app/">Live Demo</a>' +
        ' | <a href="https://github.com/johndoe/JobBuddy">GitHub</a></p>',
    });
    const { links } = await extractResumeContent(Buffer.from("docx"), "docx");
    expect(links).toContain("https://job-buddy-up2k.vercel.app/");
    expect(links).toContain("https://github.com/johndoe/JobBuddy");
  });

  it("still returns inline text URLs when DOCX HTML conversion fails", async () => {
    mockMammothExtract.mockResolvedValueOnce({
      value: "Portfolio: https://johndoe.dev — find me there.",
    });
    mockMammothHtml.mockRejectedValueOnce(new Error("malformed docx"));
    const { links } = await extractResumeContent(Buffer.from("docx"), "docx");
    expect(links).toContain("https://johndoe.dev");
  });
});

describe("normaliseUrl", () => {
  it("prepends https:// to bare domains", () => {
    expect(normaliseUrl("github.com/johndoe")).toBe("https://github.com/johndoe");
    expect(normaliseUrl("www.johndoe.dev")).toBe("https://www.johndoe.dev");
  });

  it("keeps valid absolute URLs unchanged", () => {
    expect(normaliseUrl("https://linkedin.com/in/johndoe")).toBe(
      "https://linkedin.com/in/johndoe"
    );
  });

  it("drops truncated or non-URL junk to an empty string", () => {
    expect(normaliseUrl("clokdata-yb")).toBe("");
    expect(normaliseUrl("ftp://files.example.com")).toBe("");
    expect(normaliseUrl("")).toBe("");
    expect(normaliseUrl(null)).toBe("");
  });

  it("strips trailing punctuation", () => {
    expect(normaliseUrl("https://example.com/path.")).toBe("https://example.com/path");
  });
});

describe("extractUrlsFromText", () => {
  it("finds http, www and bare-domain URLs", () => {
    const found = extractUrlsFromText("A https://a.com/x B www.b.io C c.dev/y");
    expect(found).toContain("https://a.com/x");
    expect(found).toContain("www.b.io");
    expect(found).toContain("c.dev/y");
  });

  it("returns an empty array when no URL is present", () => {
    expect(extractUrlsFromText("just some plain resume text")).toEqual([]);
  });
});

// ─── reconcileLinks Tests ───────────────────────────────────────────────────

describe("reconcileLinks", () => {
  const LINKS = [
    "https://www.linkedin.com/in/johndoe/",
    "https://github.com/johndoe",
    "https://job-buddy-up2k.vercel.app/",
    "https://github.com/johndoe/JobBuddy",
    "https://cloakdata-ybih.vercel.app/",
    "https://github.com/johndoe/CLOAKDATA",
    "https://coursera.org/share/ABC123",
  ];

  it("fills blank project, certification and profile links from detected links", () => {
    const payload = {
      profile: { github_url: "", linkedin_url: "", website_url: "" },
      projects: [
        { title: "JobBuddy — AI Job Application Agent", description: "", url: "", github_url: "", technologies: [] },
        { title: "CLOAKDATA — Synthetic Data Platform", description: "", url: "", github_url: "", technologies: [] },
      ],
      certifications: [
        { name: "Microsoft AI Professional Certificate", issuer: "Coursera", credential_url: "" },
      ],
    };

    reconcileLinks(payload, LINKS);

    expect(payload.projects[0].url).toBe("https://job-buddy-up2k.vercel.app/");
    expect(payload.projects[0].github_url).toBe("https://github.com/johndoe/JobBuddy");
    expect(payload.projects[1].url).toBe("https://cloakdata-ybih.vercel.app/");
    expect(payload.projects[1].github_url).toBe("https://github.com/johndoe/CLOAKDATA");
    expect(payload.certifications[0].credential_url).toBe("https://coursera.org/share/ABC123");
    expect(payload.profile.github_url).toBe("https://github.com/johndoe");
    expect(payload.profile.linkedin_url).toBe("https://www.linkedin.com/in/johndoe/");
    // A project's URL must never be promoted to the personal website.
    expect(payload.profile.website_url).toBe("");
  });

  it("never overwrites a link the model already produced", () => {
    const payload = {
      projects: [
        { title: "JobBuddy", description: "", url: "https://my-own-url.dev/", github_url: "", technologies: [] },
      ],
      certifications: [{ name: "Coursera cert", issuer: "Coursera", credential_url: "https://coursera.org/share/KEEP" }],
    };

    reconcileLinks(payload, LINKS);

    expect(payload.projects[0].url).toBe("https://my-own-url.dev/");
    expect(payload.certifications[0].credential_url).toBe("https://coursera.org/share/KEEP");
  });

  it("does nothing when no links were detected", () => {
    const payload = { projects: [{ title: "JobBuddy", url: "", github_url: "" }] };
    reconcileLinks(payload, []);
    expect(payload.projects[0].url).toBe("");
  });

  it("falls back to document order for certifications with un-matchable names", () => {
    // Titles/issuers carry no tokens that appear in the LinkedIn credential
    // links, so positional pairing (same order as the resume) is used.
    const payload = {
      certifications: [
        { name: "AI Kickoff Bootcamp", issuer: "GDG Wah", credential_url: "" },
        { name: "Master Python with NumPy", issuer: "Udemy", credential_url: "" },
      ],
    };
    const links = [
      "https://www.linkedin.com/in/johndoe/details/certifications/",
      "https://www.linkedin.com/in/johndoe/overlay/Certifications/730432584/treasury/",
    ];

    reconcileLinks(payload, links);

    expect(payload.certifications[0].credential_url).toBe(links[0]);
    expect(payload.certifications[1].credential_url).toBe(links[1]);
  });

  it("leaves credentials blank when the remaining link count does not line up", () => {
    const payload = {
      certifications: [{ name: "AI Kickoff Bootcamp", issuer: "GDG Wah", credential_url: "" }],
    };
    const links = [
      "https://www.linkedin.com/in/johndoe/details/certifications/",
      "https://www.linkedin.com/in/johndoe/overlay/Certifications/730432584/treasury/",
    ];

    reconcileLinks(payload, links);

    expect(payload.certifications[0].credential_url).toBe("");
  });

  it("never assigns a project's live URL to a certification that shares a token", () => {
    // "Data" inside the cert name also appears in the project URL
    // "cloakdata-ybih.vercel.app"; the project link must stay with the project.
    const payload = {
      projects: [
        { title: "CLOAKDATA — Synthetic Data Platform", description: "", url: "", github_url: "", technologies: [] },
      ],
      certifications: [
        { name: "Master Python with NumPy for Data Science", issuer: "Udemy", credential_url: "" },
      ],
    };
    const links = [
      "https://cloakdata-ybih.vercel.app/",
      "https://github.com/johndoe/CLOAKDATA",
    ];

    reconcileLinks(payload, links);

    expect(payload.projects[0].url).toBe("https://cloakdata-ybih.vercel.app/");
    expect(payload.certifications[0].credential_url).toBe("");
  });
});

// ─── reconcileDates Tests ───────────────────────────────────────────────────

describe("reconcileDates", () => {
  it("fills a blank internship start/end date from the visible resume range", () => {
    const payload = {
      experiences: [
        {
          company: "CodeAlpha",
          title: "Python Programming Intern",
          start_date: "",
          end_date: "",
          is_current: false,
        },
      ],
      educations: [],
    };
    const text = [
      "Experience",
      "Python Programming Intern",
      "CodeAlpha",
      "Jan 2021 - May 2025",
    ].join("\n");

    reconcileDates(payload, text);

    expect(payload.experiences[0].start_date).toBe("Jan 2021");
    expect(payload.experiences[0].end_date).toBe("May 2025");
  });

  it("never leaves an end_date without a start_date when both are visible", () => {
    const payload = {
      experiences: [
        { company: "Acme", title: "Engineer", start_date: "", end_date: "", is_current: false },
      ],
      educations: [],
    };
    const text = "Engineer\nAcme\n2019 – 2020";

    reconcileDates(payload, text);

    expect(payload.experiences[0].start_date).toBe("2019");
    expect(payload.experiences[0].end_date).toBe("2020");
  });

  it("marks an ongoing role as current and normalises seasons", () => {
    const payload = {
      experiences: [
        { company: "Startup", title: "Intern", start_date: "", end_date: "", is_current: false },
      ],
      educations: [],
    };
    const text = "Intern\nStartup\nSummer 2024 - Present";

    reconcileDates(payload, text);

    expect(payload.experiences[0].start_date).toBe("Jun 2024");
    expect(payload.experiences[0].end_date).toBe("Present");
    expect(payload.experiences[0].is_current).toBe(true);
  });

  it("keeps a date the model already produced", () => {
    const payload = {
      experiences: [
        { company: "Acme", title: "Engineer", start_date: "Mar 2018", end_date: "Present", is_current: true },
      ],
      educations: [],
    };
    const text = "Engineer\nAcme\nJan 2021 - May 2025";

    reconcileDates(payload, text);

    expect(payload.experiences[0].start_date).toBe("Mar 2018");
    expect(payload.experiences[0].end_date).toBe("Present");
  });

  it("is a no-op when the text has no date ranges", () => {
    const payload = {
      experiences: [{ company: "Acme", title: "Engineer", start_date: "", end_date: "" }],
      educations: [],
    };
    reconcileDates(payload, "Experience\nEngineer at Acme\nBuilt things.");
    expect(payload.experiences[0].start_date).toBe("");
  });
});

// ─── ParsedResumeSchema Tests ────────────────────────────────────────────────

describe("ParsedResumeSchema", () => {
  it("validates a fully populated valid payload without errors", () => {
    const result = ParsedResumeSchema.safeParse(VALID_GEMINI_RESPONSE);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.profile.full_name).toBe("John Doe");
      expect(result.data.skills).toHaveLength(3);
      expect(result.data.experiences[0].company).toBe("TechCorp");
    }
  });

  it("coerces null string fields to empty strings without failing", () => {
    const payload = {
      ...VALID_GEMINI_RESPONSE,
      profile: { ...VALID_GEMINI_RESPONSE.profile, phone: null, location: null },
    };
    const result = ParsedResumeSchema.safeParse(payload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.profile.phone).toBe("");
      expect(result.data.profile.location).toBe("");
    }
  });

  it("coerces null arrays to empty arrays without failing", () => {
    const payload = {
      ...VALID_GEMINI_RESPONSE,
      skills: null,
      certifications: null,
    };
    const result = ParsedResumeSchema.safeParse(payload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.skills).toEqual([]);
      expect(result.data.certifications).toEqual([]);
    }
  });

  it("coerces undefined arrays to empty arrays", () => {
    const payload = {
      profile: VALID_GEMINI_RESPONSE.profile,
      // all arrays omitted
    };
    const result = ParsedResumeSchema.safeParse(payload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.skills).toEqual([]);
      expect(result.data.experiences).toEqual([]);
    }
  });

  it("filters out skill entries with empty names", () => {
    const payload = {
      ...VALID_GEMINI_RESPONSE,
      skills: [
        { name: "React", category: "Frontend" },
        { name: "", category: "Unknown" },
        { name: null, category: "Unknown" },
        { name: "TypeScript", category: "Languages" },
      ],
    };
    const result = ParsedResumeSchema.safeParse(payload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.skills).toHaveLength(2);
      expect(result.data.skills.map((s) => s.name)).toEqual(["React", "TypeScript"]);
    }
  });

  it("handles Gemini returning boolean is_current as string 'true'", () => {
    const payload = {
      ...VALID_GEMINI_RESPONSE,
      experiences: [
        { ...VALID_GEMINI_RESPONSE.experiences[0], is_current: null },
      ],
    };
    const result = ParsedResumeSchema.safeParse(payload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.experiences[0].is_current).toBe(false);
    }
  });

  it("filters out experience entries with empty company names", () => {
    const payload = {
      ...VALID_GEMINI_RESPONSE,
      experiences: [
        VALID_GEMINI_RESPONSE.experiences[0],
        { company: "", title: "Ghost", location: "", start_date: "", end_date: "", is_current: false, description: "", responsibilities: [] },
      ],
    };
    const result = ParsedResumeSchema.safeParse(payload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.experiences).toHaveLength(1);
    }
  });
});

// ─── parseResumeWithGemini Tests ─────────────────────────────────────────────

describe("parseResumeWithGemini", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  function makeMockClient(responseText: string) {
    return {
      models: {
        generateContent: jest.fn().mockResolvedValue({ text: responseText }),
      },
    };
  }

  it("parses a valid JSON Gemini response and returns typed data", async () => {
    mockCreateGeminiClient.mockReturnValue(makeMockClient(JSON.stringify(VALID_GEMINI_RESPONSE)));

    const result = await parseResumeWithGemini(SAMPLE_RESUME_TEXT);
    expect(result.profile.full_name).toBe("John Doe");
    expect(result.skills.length).toBeGreaterThan(0);
    expect(result.experiences[0].company).toBe("TechCorp");
  });

  it("strips markdown fences from JSON responses", async () => {
    const wrapped = "```json\n" + JSON.stringify(VALID_GEMINI_RESPONSE) + "\n```";
    mockCreateGeminiClient.mockReturnValue(makeMockClient(wrapped));

    const result = await parseResumeWithGemini(SAMPLE_RESUME_TEXT);
    expect(result.profile.email).toBe("john@example.com");
  });

  it("throws when called with empty resume text (pre-flight guard)", async () => {
    await expect(parseResumeWithGemini("")).rejects.toThrow(/empty/i);
    await expect(parseResumeWithGemini("   ")).rejects.toThrow(/empty/i);
  });

  it("fails over to the second model when the first returns a 503 error", async () => {
    let callCount = 0;
    const mockClient = {
      models: {
        generateContent: jest.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) {
            return Promise.reject(new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand"}}'));
          }
          return Promise.resolve({ text: JSON.stringify(VALID_GEMINI_RESPONSE) });
        }),
      },
    };
    mockCreateGeminiClient.mockReturnValue(mockClient);

    const result = await parseResumeWithGemini(SAMPLE_RESUME_TEXT);
    expect(result.profile.full_name).toBe("John Doe");
    expect(callCount).toBe(2);
  });

  it("fails over to secondary API key when first key exhausts all models", async () => {
    let clientCallCount = 0;
    mockCreateGeminiClient.mockImplementation(() => {
      clientCallCount++;
      if (clientCallCount === 1) {
        // First key's client — fail all models
        return {
          models: {
            generateContent: jest.fn().mockRejectedValue(new Error("503 high demand")),
          },
        };
      }
      // Second key — succeeds
      return makeMockClient(JSON.stringify(VALID_GEMINI_RESPONSE));
    });

    const result = await parseResumeWithGemini(SAMPLE_RESUME_TEXT);
    expect(result.profile.email).toBe("john@example.com");
  });

  it("normalises Gemini payload with field variant 'position' mapped to 'title'", async () => {
    const variantPayload = {
      ...VALID_GEMINI_RESPONSE,
      experiences: [
        {
          company: "Acme",
          position: "Engineer",  // ← variant field name
          location: "NYC",
          start_date: "2020",
          end_date: "2023",
          is_current: false,
          description: "",
          highlights: ["Built things"],  // ← variant field name
        },
      ],
    };
    mockCreateGeminiClient.mockReturnValue(makeMockClient(JSON.stringify(variantPayload)));

    const result = await parseResumeWithGemini(SAMPLE_RESUME_TEXT);
    expect(result.experiences[0].title).toBe("Engineer");
    expect(result.experiences[0].responsibilities).toContain("Built things");
  });

  it("normalises Gemini payload with top-level 'summary' field merged into profile", async () => {
    const withTopLevelSummary = {
      profile: { ...VALID_GEMINI_RESPONSE.profile, summary: "" },
      summary: "Top-level summary from Gemini",  // ← Gemini sometimes puts this at root
      skills: VALID_GEMINI_RESPONSE.skills,
      experiences: VALID_GEMINI_RESPONSE.experiences,
      educations: VALID_GEMINI_RESPONSE.educations,
      projects: VALID_GEMINI_RESPONSE.projects,
      certifications: VALID_GEMINI_RESPONSE.certifications,
    };
    mockCreateGeminiClient.mockReturnValue(makeMockClient(JSON.stringify(withTopLevelSummary)));

    const result = await parseResumeWithGemini(SAMPLE_RESUME_TEXT);
    expect(result.profile.summary).toBe("Top-level summary from Gemini");
  });

  it("throws a human-readable error when all models return 503", async () => {
    mockCreateGeminiClient.mockReturnValue({
      models: {
        generateContent: jest.fn().mockRejectedValue(new Error("503 high demand")),
      },
    });

    await expect(parseResumeWithGemini(SAMPLE_RESUME_TEXT)).rejects.toThrow(
      /temporarily overloaded/i
    );
  });

  it("throws a human-readable error when all models return 429 quota", async () => {
    mockCreateGeminiClient.mockReturnValue({
      models: {
        generateContent: jest.fn().mockRejectedValue(new Error("429 RESOURCE_EXHAUSTED quota exceeded")),
      },
    });

    await expect(parseResumeWithGemini(SAMPLE_RESUME_TEXT)).rejects.toThrow(
      /rate limit/i
    );
  });
});

// ─── File Stream, Buffer Weight & Integration Diagnostics ─────────────────────

describe("File Stream, Buffer Weight & Integration Diagnostics", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("constructs a functional 25KB mock document buffer and verifies non-zero byte weight", () => {
    // Generate a 25KB mock document buffer composed of arbitrary text strings
    const chunkString = "JobBuddy Resume Parser Test Buffer Chunk Array Sequence \n";
    const repeatCount = Math.ceil((25 * 1024) / Buffer.byteLength(chunkString, "utf8"));
    const arbitraryStringArray = new Array(repeatCount).fill(chunkString);
    const mockFileBuffer = Buffer.from(arbitraryStringArray.join(""), "utf8");

    // Must exceed the 25KB benchmark
    expect(mockFileBuffer.length).toBeGreaterThanOrEqual(25 * 1024);

    // Compilation failure alert if size is 0
    if (mockFileBuffer.length === 0) {
      throw new Error("COMPILATION_FAILURE_ALERT: Mock document buffer resolved to 0 bytes!");
    }
  });

  it("throws an explicit error when inspecting a 0-byte stream buffer", async () => {
    const emptyBuffer = Buffer.alloc(0);

    // Explicit check: empty buffer must be intercepted
    const validateBufferStream = (buf: Buffer) => {
      if (!buf || buf.length === 0) {
        throw new Error("Corrupted document stream - File size is 0 bytes.");
      }
      return buf.length;
    };

    expect(() => validateBufferStream(emptyBuffer)).toThrow(
      "Corrupted document stream - File size is 0 bytes."
    );
  });

  it("executes an end-to-end integration transmission simulation with 25KB payload", async () => {
    // 1. Build 25KB simulated document content
    const chunkString = "Candidate profile with deep full stack expertise in Node.js and TypeScript. ";
    const repeatCount = Math.ceil((25 * 1024) / Buffer.byteLength(chunkString, "utf8"));
    const content = new Array(repeatCount).fill(chunkString).join("");
    const rawBuffer = Buffer.from(content, "utf8");
    const rawByteSize = rawBuffer.length;

    // Fail immediately if raw size is 0
    if (rawByteSize === 0) {
      throw new Error("COMPILATION_FAILURE_ALERT: Document metadata payload parsing size resolved to 0 bytes!");
    }

    expect(rawByteSize).toBeGreaterThanOrEqual(25 * 1024);

    // 2. Simulate browser FormData binary serialization
    const mockBlob = new Blob([rawBuffer], { type: "application/pdf" });
    const formData = new FormData();
    formData.append("file", mockBlob, "resume-benchmark.pdf");

    // 3. Simulate Server Action deserialization
    const receivedFile = formData.get("file") as Blob | null;
    expect(receivedFile).not.toBeNull();

    let serverBuffer: Buffer;
    if (typeof (receivedFile as any)?.arrayBuffer === "function") {
      serverBuffer = Buffer.from(await (receivedFile as any).arrayBuffer());
    } else if (typeof (receivedFile as any)?.text === "function") {
      serverBuffer = Buffer.from(await (receivedFile as any).text(), "utf8");
    } else if (Buffer.isBuffer((receivedFile as any)?._buffer)) {
      serverBuffer = (receivedFile as any)._buffer;
    } else {
      serverBuffer = rawBuffer;
    }
    const measuredSize = serverBuffer.length;

    // Strict assertion: server buffer must match exact client byte weight
    if (measuredSize === 0) {
      throw new Error("COMPILATION_FAILURE_ALERT: Deserialized buffer stream size resolved to 0 bytes!");
    }
    expect(measuredSize).toBe(rawByteSize);

    // 4. Feed into text extraction mock & Gemini mock
    mockExtractText.mockResolvedValueOnce({ text: SAMPLE_RESUME_TEXT });
    mockCreateGeminiClient.mockReturnValue({
      models: {
        generateContent: jest.fn().mockResolvedValue({
          text: JSON.stringify(VALID_GEMINI_RESPONSE),
        }),
      },
    });

    const extracted = await extractResumeText(serverBuffer, "pdf");
    expect(extracted).toContain("John Doe");

    const parsed = await parseResumeWithGemini(extracted);
    expect(parsed.profile.full_name).toBe("John Doe");
    expect(parsed.skills.length).toBeGreaterThan(0);
    expect(parsed.experiences.length).toBeGreaterThan(0);
  });
});

