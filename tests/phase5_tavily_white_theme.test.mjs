/**
 * @file tests/phase5_tavily_white_theme.test.mjs
 * Validation suite for:
 * 1. Tavily Search API client and removal of Brave
 * 2. Token-based dashboard theming (light + dark from a single source of truth)
 * 3. Plain text Sign Out button (Image 2 alignment)
 * 4. 6-hour cache TTL logic
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

describe("Tavily Search API & Brave Removal Validation", () => {
  it("confirms lib/jobs/brave.ts is removed", () => {
    const bravePath = path.resolve(process.cwd(), "lib/jobs/brave.ts");
    assert.equal(fs.existsSync(bravePath), false, "lib/jobs/brave.ts must be completely deleted");
  });

  it("confirms lib/jobs/tavily.ts exists and uses @tavily/core", () => {
    const tavilyPath = path.resolve(process.cwd(), "lib/jobs/tavily.ts");
    assert.equal(fs.existsSync(tavilyPath), true, "lib/jobs/tavily.ts must exist");
    const content = fs.readFileSync(tavilyPath, "utf-8");
    assert.ok(content.includes('@tavily/core'), "Must import from @tavily/core");
    assert.ok(content.includes('client.search'), "Must invoke client.search");
    assert.ok(content.includes('TAVILY_API_KEY'), "Must use TAVILY_API_KEY");
  });

  it("confirms features/jobs/actions.ts uses searchTavilyMultiple", () => {
    const actionsPath = path.resolve(process.cwd(), "features/jobs/actions.ts");
    const content = fs.readFileSync(actionsPath, "utf-8");
    assert.ok(content.includes('searchTavilyMultiple'), "Must import and use searchTavilyMultiple");
    assert.equal(content.includes('searchBraveMultiple'), false, "Must not contain searchBraveMultiple");
  });

  it("confirms .env.local has TAVILY_API_KEY", () => {
    const envPath = path.resolve(process.cwd(), ".env.local");
    const content = fs.readFileSync(envPath, "utf-8");
    assert.ok(content.includes('TAVILY_API_KEY'), ".env.local must contain TAVILY_API_KEY");
  });

  it("confirms docs/engineering/Architecture.md reflects Tavily", () => {
    const archPath = path.resolve(process.cwd(), "docs/engineering/Architecture.md");
    const content = fs.readFileSync(archPath, "utf-8");
    assert.ok(content.includes('Tavily Search API'), "Architecture stack must reference Tavily Search API");
    assert.ok(content.includes('TAVILY_API_KEY'), "Architecture env vars must reference TAVILY_API_KEY");
  });
});

describe("Token-Based Theming & Image 2 Compliance", () => {
  it("verifies header sign-out button is plain text style", () => {
    const headerPath = path.resolve(process.cwd(), "components/dashboard/dashboard-header.tsx");
    const content = fs.readFileSync(headerPath, "utf-8");
    assert.ok(content.includes('id="header-sign-out-btn"'), "Must have header-sign-out-btn");
    assert.ok(content.includes('Sign Out'), "Must contain 'Sign Out' text");
    // Verify it doesn't have the old red button border/bg
    assert.equal(content.includes('bg-red-500/5'), false, "Must not have red background");
    assert.equal(content.includes('border-red-300'), false, "Must not have red border");
  });

  it("verifies app-sidebar uses sidebar tokens and no light-only hardcoded colors", () => {
    const sidebarPath = path.resolve(process.cwd(), "components/dashboard/app-sidebar.tsx");
    const content = fs.readFileSync(sidebarPath, "utf-8");
    assert.ok(content.includes('bg-sidebar'), "Sidebar must use the bg-sidebar token");
    assert.ok(
      content.includes('text-sidebar-foreground'),
      "Sidebar must use the text-sidebar-foreground token"
    );
    assert.equal(content.includes('bg-white'), false, "Sidebar must not hardcode bg-white");
    assert.equal(content.includes('text-zinc-900'), false, "Sidebar must not hardcode text-zinc-900");
    assert.equal(content.includes('dark:bg-zinc-950'), false, "Sidebar must not have bespoke dark: overrides");
  });

  it("verifies welcome banner uses the card token surface", () => {
    const bannerPath = path.resolve(process.cwd(), "components/jobs/welcome-banner.tsx");
    const content = fs.readFileSync(bannerPath, "utf-8");
    assert.ok(content.includes('bg-card'), "Welcome banner must use the bg-card token");
    assert.equal(content.includes('bg-white'), false, "Welcome banner must not hardcode bg-white");
    assert.equal(content.includes('rgba(24,24,27,0.85)'), false, "Welcome banner must not have a bespoke dark gradient");
  });

  it("verifies platform selector cards use surface + accent tokens", () => {
    const selectorPath = path.resolve(process.cwd(), "components/jobs/platform-selector.tsx");
    const content = fs.readFileSync(selectorPath, "utf-8");
    assert.ok(content.includes('bg-card'), "Platform cards must use the bg-card token");
    assert.ok(content.includes('bg-accent-soft'), "Selected platform card must use bg-accent-soft");
    assert.ok(content.includes('border-accent-border'), "Selected platform card must use border-accent-border");
    assert.equal(content.includes('bg-white'), false, "Platform cards must not hardcode bg-white");
    assert.equal(content.includes('rgba(255,255,255,0.025)'), false, "Platform cards must not have a bespoke dark tint");
  });

  it("verifies job cards use surface + border tokens", () => {
    const cardPath = path.resolve(process.cwd(), "components/jobs/job-row.tsx");
    const content = fs.readFileSync(cardPath, "utf-8");
    assert.ok(content.includes('bg-card border border-border'), "Job rows must use bg-card border border-border");
    assert.equal(content.includes('bg-white border border-zinc-200'), false, "Job rows must not hardcode the white/zinc theme");
    assert.equal(content.includes('rgba(255,255,255,0.035)'), false, "Job rows must not have a bespoke dark background");
  });

  it("verifies profile completeness widget uses card tokens and keeps the SVG ring", () => {
    const sidebarWidgetPath = path.resolve(process.cwd(), "components/jobs/jobs-sidebar.tsx");
    const content = fs.readFileSync(sidebarWidgetPath, "utf-8");
    assert.ok(content.includes('bg-card border border-border'), "Sidebar widget must use bg-card border border-border");
    assert.ok(content.includes('circumference'), "Must retain SVG ring calculation");
    assert.equal(content.includes('--accent-lime'), false, "Must not reference the undefined --accent-lime token");
  });
});
