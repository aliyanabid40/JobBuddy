/**
 * @file app/api/profile/resume/route.ts
 * GET  - Download an up-to-date ATS-friendly Resume PDF generated from current profile fields.
 * POST - Generate & save the updated Resume PDF to Supabase Storage + `resumes` table so AI Apply uses it.
 */

import { NextResponse } from "next/server";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateResumePdfFromProfile, type ResumePdfInput } from "@/lib/profile/resume-pdf";

async function loadUserProfileData(userId: string): Promise<ResumePdfInput> {
  const admin = createAdminClient();

  const [profileRes, skillsRes, expRes, eduRes, projRes, certRes] = await Promise.all([
    admin.from("profiles").select("*").eq("id", userId).maybeSingle(),
    admin.from("skills").select("name, category").eq("user_id", userId),
    admin.from("experiences").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    admin.from("educations").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    admin.from("projects").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    admin.from("certifications").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
  ]);

  return {
    profile: profileRes.data || {},
    skills: skillsRes.data || [],
    experiences: expRes.data || [],
    educations: eduRes.data || [],
    projects: projRes.data || [],
    certifications: certRes.data || [],
  };
}

export async function GET() {
  await connection();
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const data = await loadUserProfileData(user.id);
    const pdfBytes = await generateResumePdfFromProfile(data);
    const safeName = (data.profile.full_name || "JobBuddy_Resume").replace(/[^a-zA-Z0-9_-]/g, "_");

    return new NextResponse(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safeName}_Updated_Resume.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err: any) {
    console.error("[api/profile/resume GET] error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to generate resume PDF" },
      { status: 500 }
    );
  }
}

export async function POST() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const data = await loadUserProfileData(user.id);
    const pdfBytes = await generateResumePdfFromProfile(data);
    const buffer = Buffer.from(pdfBytes);

    const safeName = (data.profile.full_name || "Resume").replace(/[^a-zA-Z0-9_-]/g, "_");
    const fileName = `${safeName}_Updated_Resume.pdf`;
    const storagePath = `${user.id}/${Date.now()}-${fileName}`;

    const admin = createAdminClient();
    try {
      const { data: buckets } = await admin.storage.listBuckets();
      if (!buckets?.some((b) => b.name === "resumes")) {
        await admin.storage.createBucket("resumes", {
          public: false,
          fileSizeLimit: 10485760,
        });
      }
    } catch {
      // Bucket may already exist
    }

    const { error: uploadError } = await admin.storage
      .from("resumes")
      .upload(storagePath, buffer, {
        contentType: "application/pdf",
        upsert: false,
      });

    if (uploadError) {
      throw new Error(`Storage upload failed: ${uploadError.message}`);
    }

    const { data: inserted, error: insertError } = await admin
      .from("resumes")
      .insert({
        user_id: user.id,
        storage_path: storagePath,
        file_type: "pdf",
        file_name: fileName,
        file_size: buffer.length,
        parse_status: "done",
      })
      .select("id, file_name, created_at")
      .single();

    if (insertError) {
      throw new Error(`Database record creation failed: ${insertError.message}`);
    }

    return NextResponse.json({
      ok: true,
      resume: inserted,
      message: "Updated resume synced! AI Apply will now use this latest PDF.",
    });
  } catch (err: any) {
    console.error("[api/profile/resume POST] error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to sync updated resume" },
      { status: 500 }
    );
  }
}
