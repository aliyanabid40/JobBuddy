/**
 * @file app/api/apply/route.ts
 * Backward compatibility alias for POST /api/applications.
 */

import { POST as applicationsPost } from "@/app/api/applications/route";

export const POST = applicationsPost;
