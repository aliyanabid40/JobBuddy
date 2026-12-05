/**
 * @file lib/profile/resume-pdf.ts
 * Generates a clean, ATS-friendly PDF resume directly from the user's live profile data.
 *
 * ATS best practices applied:
 *  - Single-column layout (no tables/sidebars that scramble parsing)
 *  - Standard section headings: Summary, Work Experience, Skills, Education, Projects, Certifications
 *  - Skills grouped by category with bold labels
 *  - Reverse-chronological ordering for experience/education/projects
 *  - Standard sans-serif font (Helvetica), 10-12pt body
 *  - No images, charts, or skill bars
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export interface ResumePdfInput {
  profile: {
    full_name?: string | null;
    email?: string | null;
    phone?: string | null;
    location?: string | null;
    linkedin_url?: string | null;
    github_url?: string | null;
    portfolio_url?: string | null;
    summary?: string | null;
  };
  skills: Array<{ name: string; category?: string | null }>;
  experiences: Array<{
    company: string;
    title: string;
    location?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    is_current?: boolean | null;
    responsibilities?: string[] | null;
  }>;
  educations: Array<{
    institution: string;
    degree: string;
    field_of_study?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    graduation_year?: number | string | null;
    gpa?: string | null;
  }>;
  projects: Array<{
    title: string;
    description?: string | null;
    url?: string | null;
    technologies?: string[] | null;
  }>;
  certifications: Array<{
    name: string;
    issuer?: string | null;
    issue_date?: string | null;
    credential_url?: string | null;
  }>;
}

/** Sanitize text for WinAnsi encoding used by StandardFonts */
function safeText(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2022/g, "*")
    .replace(/[^\x20-\x7E\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extract a 4-digit year from a date string, or return null */
function extractYear(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const match = String(dateStr).match(/\b(19|20)\d{2}\b/);
  return match ? match[0] : null;
}

export async function generateResumePdfFromProfile(data: ResumePdfInput): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612; // Letter width
  const pageHeight = 792; // Letter height
  const marginX = 54; // ~0.75 inch (ATS-safe, between 0.5 and 1 inch)
  const maxWidth = pageWidth - marginX * 2;
  const bottomMargin = 54;

  let page: PDFPage = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - marginX;

  const ensureSpace = (needed: number) => {
    if (y - needed < bottomMargin) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - marginX;
    }
  };

  const wrapLines = (text: string, font: PDFFont, size: number, width: number): string[] => {
    const clean = safeText(text);
    if (!clean) return [];
    const words = clean.split(" ");
    const lines: string[] = [];
    let current = "";

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  };

  const drawTextLines = (
    text: string,
    options: { font?: PDFFont; size?: number; color?: [number, number, number]; indent?: number; lineHeight?: number } = {}
  ) => {
    const font = options.font ?? fontRegular;
    const size = options.size ?? 10;
    const indent = options.indent ?? 0;
    const lineHeight = options.lineHeight ?? size * 1.45;
    const [r, g, b] = options.color ?? [0.15, 0.15, 0.15];

    const lines = wrapLines(text, font, size, maxWidth - indent);
    for (const line of lines) {
      ensureSpace(lineHeight);
      page.drawText(line, {
        x: marginX + indent,
        y,
        size,
        font,
        color: rgb(r, g, b),
      });
      y -= lineHeight;
    }
  };

  const drawSectionHeader = (title: string) => {
    ensureSpace(28);
    y -= 6;
    page.drawText(safeText(title).toUpperCase(), {
      x: marginX,
      y,
      size: 11,
      font: fontBold,
      color: rgb(0.08, 0.08, 0.08),
    });
    y -= 4;
    page.drawLine({
      start: { x: marginX, y },
      end: { x: pageWidth - marginX, y },
      thickness: 0.8,
      color: rgb(0.7, 0.7, 0.7),
    });
    y -= 13;
  };

  // --- Header (Name + Contact) ---
  const fullName = safeText(data.profile.full_name) || "Candidate Resume";
  page.drawText(fullName, {
    x: marginX,
    y,
    size: 22,
    font: fontBold,
    color: rgb(0.05, 0.05, 0.05),
  });
  y -= 20;

  const contactParts = [
    data.profile.email,
    data.profile.phone,
    data.profile.location,
  ]
    .map((v) => safeText(v))
    .filter(Boolean);

  if (contactParts.length > 0) {
    drawTextLines(contactParts.join("  |  "), { size: 9.5, color: [0.3, 0.3, 0.3] });
  }

  const linkParts = [
    data.profile.linkedin_url,
    data.profile.github_url,
    data.profile.portfolio_url,
  ]
    .map((v) => safeText(v))
    .filter(Boolean);

  if (linkParts.length > 0) {
    drawTextLines(linkParts.join("  |  "), { size: 9, color: [0.15, 0.35, 0.65] });
  }

  y -= 2;

  // --- Professional Summary ---
  if (data.profile.summary?.trim()) {
    drawSectionHeader("Professional Summary");
    drawTextLines(data.profile.summary, { size: 10.5, color: [0.2, 0.2, 0.2] });
  }

  // --- Work Experience (reverse-chronological) ---
  const validExperiences = data.experiences.filter(
    (e) => e.title?.trim() || e.company?.trim()
  );
  if (validExperiences.length > 0) {
    drawSectionHeader("Work Experience");
    for (const exp of validExperiences) {
      ensureSpace(36);
      const dateStr = [
        exp.start_date ? safeText(exp.start_date) : null,
        exp.is_current ? "Present" : exp.end_date ? safeText(exp.end_date) : null,
      ]
        .filter(Boolean)
        .join(" - ");

      const titleCompany = `${safeText(exp.title)} - ${safeText(exp.company)}`;
      const locationStr = exp.location ? `, ${safeText(exp.location)}` : "";
      drawTextLines(`${titleCompany}${locationStr}`, {
        font: fontBold,
        size: 11,
        color: [0.08, 0.08, 0.08],
      });
      if (dateStr) {
        drawTextLines(dateStr, { size: 9, color: [0.4, 0.4, 0.4] });
      }

      const bullets = Array.isArray(exp.responsibilities) ? exp.responsibilities : [];
      for (const bullet of bullets) {
        if (bullet?.trim()) {
          drawTextLines(`- ${bullet.trim()}`, { size: 10, indent: 12, color: [0.2, 0.2, 0.2] });
        }
      }
      y -= 8;
    }
  }

  // --- Skills (grouped by category) ---
  const validSkills = data.skills.filter((s) => s.name?.trim());
  if (validSkills.length > 0) {
    drawSectionHeader("Skills");
    // Group skills by category
    const grouped = new Map<string, string[]>();
    for (const s of validSkills) {
      const cat = safeText(s.category) || "General";
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat)!.push(safeText(s.name));
    }

    // Sort categories: keep "General" last if present, others alphabetical
    const categories = Array.from(grouped.keys()).sort((a, b) => {
      if (a === "General") return 1;
      if (b === "General") return -1;
      return a.localeCompare(b);
    });

    for (const category of categories) {
      const skillsList = grouped.get(category)!.join(", ");
      // Draw category label bold, then skills on same line if it fits
      const label = `${category}: `;
      const labelWidth = fontBold.widthOfTextAtSize(label, 10);
      const skillsWidth = maxWidth - labelWidth;
      const skillLines = wrapLines(skillsList, fontRegular, 10, skillsWidth);

      if (skillLines.length > 0) {
        ensureSpace(14);
        page.drawText(label, {
          x: marginX,
          y,
          size: 10,
          font: fontBold,
          color: rgb(0.1, 0.1, 0.1),
        });
        // First line of skills right after the label
        page.drawText(skillLines[0], {
          x: marginX + labelWidth,
          y,
          size: 10,
          font: fontRegular,
          color: rgb(0.2, 0.2, 0.2),
        });
        y -= 14;
        // Remaining wrapped lines with indent
        for (let i = 1; i < skillLines.length; i++) {
          ensureSpace(14);
          page.drawText(skillLines[i], {
            x: marginX + labelWidth,
            y,
            size: 10,
            font: fontRegular,
            color: rgb(0.2, 0.2, 0.2),
          });
          y -= 14;
        }
      }
    }
  }

  // --- Projects ---
  const validProjects = data.projects.filter((p) => p.title?.trim());
  if (validProjects.length > 0) {
    drawSectionHeader("Projects");
    for (const proj of validProjects) {
      ensureSpace(30);
      const titleLine = proj.url
        ? `${safeText(proj.title)}  (${safeText(proj.url)})`
        : safeText(proj.title);
      drawTextLines(titleLine, {
        font: fontBold,
        size: 11,
        color: [0.08, 0.08, 0.08],
      });
      if (proj.description?.trim()) {
        drawTextLines(`- ${proj.description.trim()}`, {
          size: 10,
          indent: 12,
          color: [0.2, 0.2, 0.2],
        });
      }
      const techs = Array.isArray(proj.technologies)
        ? proj.technologies.filter((t) => t?.trim())
        : [];
      if (techs.length > 0) {
        drawTextLines(`Technologies: ${techs.join(", ")}`, {
          size: 9,
          indent: 12,
          color: [0.35, 0.35, 0.35],
        });
      }
      y -= 6;
    }
  }

  // --- Education ---
  const validEducations = data.educations.filter(
    (e) => e.institution?.trim() || e.degree?.trim()
  );
  if (validEducations.length > 0) {
    drawSectionHeader("Education");
    for (const edu of validEducations) {
      ensureSpace(28);
      const degreeLine = [edu.degree, edu.field_of_study]
        .map((v) => safeText(v))
        .filter(Boolean)
        .join(" in ");
      const instLine = `${degreeLine}${degreeLine ? " - " : ""}${safeText(edu.institution)}`;
      drawTextLines(instLine, {
        font: fontBold,
        size: 11,
        color: [0.08, 0.08, 0.08],
      });

      // Derive graduation year from end_date or graduation_year field
      const gradYear = extractYear(edu.end_date) || (edu.graduation_year ? String(edu.graduation_year) : null);
      const meta = [gradYear ? `Graduated ${gradYear}` : null, edu.gpa ? `GPA: ${safeText(edu.gpa)}` : null]
        .filter(Boolean)
        .join("  |  ");
      if (meta) {
        drawTextLines(meta, { size: 9, color: [0.4, 0.4, 0.4] });
      }
      y -= 4;
    }
  }

  // --- Certifications ---
  const validCerts = data.certifications.filter((c) => c.name?.trim());
  if (validCerts.length > 0) {
    drawSectionHeader("Certifications");
    for (const cert of validCerts) {
      ensureSpace(24);
      const parts = [safeText(cert.name)];
      if (cert.issuer) parts.push(`Issued by ${safeText(cert.issuer)}`);
      if (cert.issue_date) parts.push(safeText(cert.issue_date));
      drawTextLines(parts.join(" - "), {
        font: fontBold,
        size: 10.5,
        color: [0.1, 0.1, 0.1],
      });
      if (cert.credential_url?.trim()) {
        drawTextLines(`Credential: ${safeText(cert.credential_url)}`, {
          size: 9,
          indent: 12,
          color: [0.15, 0.35, 0.65],
        });
      }
      y -= 3;
    }
  }

  return await pdfDoc.save();
}
