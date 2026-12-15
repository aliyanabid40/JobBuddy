import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculateDetailedCompleteness,
  calculateProfileCompleteness,
  REQUIRED_SECTIONS,
  OPTIONAL_SECTIONS,
  isValidUrl,
} from "../lib/profile/completeness.ts";

test("Profile Completeness Bug: 75% Certifications does NOT give 99% or 100%", () => {
  // Scenario matching user screenshot:
  // Personal (100%), Summary (100%), Skills (100%), Experience (100%), Education (100%), Projects (100%)
  // Certifications (75% because Credential URL is empty)
  const result = calculateDetailedCompleteness({
    profile: {
      full_name: "Aliyan Abid",
      email: "aliyanabid10@gmail.com",
      phone: "+1 555-0100",
      location: "San Francisco, CA",
      summary: "Experienced Senior Full Stack Software Engineer specializing in Next.js, TypeScript, and AI agent architectures.",
    },
    skills: [
      { name: "TypeScript", category: "Languages" },
      { name: "Next.js", category: "Frameworks" },
      { name: "PostgreSQL", category: "Databases" },
      { name: "Node.js", category: "Backend" },
      { name: "React", category: "Frontend" },
      { name: "Tailwind CSS", category: "Frontend" },
    ],
    experiences: [
      {
        company: "Tech Corp",
        title: "Senior Engineer",
        start_date: "2021",
        end_date: "Present",
        responsibilities: ["Built AI applications"],
      },
    ],
    educations: [
      {
        institution: "University of Technology",
        degree: "B.S. Computer Science",
      },
    ],
    projects: [
      {
        title: "ScaleETL",
        description: "High performance CLI for data ETL",
        url: "https://github.com/example/scale-etl",
      },
    ],
    certifications: [
      {
        name: "Microsoft AI and Machine Learning Learning Path",
        issuer: "Microsoft",
        issue_date: "2023",
        credential_url: "", // EMPTY!
      },
    ],
  });

  assert.equal(result.certifications, 75, "Certifications section should be 75% (3 of 4 fields)");
  // Weighted sum: 20 + 15 + 15 + 25 + 15 + 5 + (75 * 0.05 = 3.75) = 98.75 -> floor(98.75) = 98%
  assert.equal(result.overall, 98, "Overall must floor (98), not round to 99");
  assert.equal(
    result.isComplete,
    true,
    "A missing (recommended) credential_url must NOT block completeness"
  );
  assert.equal(result.canApply, true, "98% must clear the 80% apply threshold");
  assert.ok(
    result.recommendedFields.some((f) => f.field === "credential_url" && f.section === "certifications"),
    "missing credential_url must surface as a recommended (non-blocking) field"
  );
  assert.ok(
    !result.missingFields.some((f) => f.field === "credential_url"),
    "credential_url must NOT appear in blocking missingFields"
  );
});

test("Config and Sections: Optional sections skipped if 0 items", () => {
  assert.deepEqual([...REQUIRED_SECTIONS], ["personal", "summary", "skills", "experience", "education"]);
  assert.deepEqual([...OPTIONAL_SECTIONS], ["projects", "certifications"]);

  // Profile with all required sections filled, 0 projects, 0 certifications
  const result = calculateDetailedCompleteness({
    profile: {
      full_name: "Jane Doe",
      email: "jane@example.com",
      phone: "+1 555-0199",
      location: "New York, NY",
      summary: "Full stack developer with 5+ years of experience building modern web apps.",
    },
    skills: [
      { name: "JavaScript", category: "Languages" },
      { name: "React", category: "Frontend" },
      { name: "Node.js", category: "Backend" },
      { name: "SQL", category: "Databases" },
      { name: "Docker", category: "DevOps" },
      { name: "GraphQL", category: "API" },
    ],
    experiences: [
      {
        company: "Acme Inc",
        title: "Full Stack Engineer",
        start_date: "2020",
        end_date: "Present",
      },
    ],
    educations: [
      {
        institution: "NYU",
        degree: "B.S. Software Engineering",
      },
    ],
    projects: [],
    certifications: [],
  });

  assert.equal(result.isComplete, true, "Should be complete without optional sections if 0 items");
  assert.equal(result.canApply, true, "A 100% profile clears the apply threshold");
  assert.equal(result.overall, 100, "Should be 100% when all required sections are 100%");
  assert.equal(result.missingFields.length, 0);
});

test("URL validation helper isValidUrl", () => {
  assert.equal(isValidUrl("https://credentials.microsoft.com/123"), true);
  assert.equal(isValidUrl("http://example.com"), true);
  assert.equal(isValidUrl("not-a-url"), false);
  assert.equal(isValidUrl(""), false);
  assert.equal(isValidUrl(null), false);
  assert.equal(isValidUrl(undefined), false);
});
