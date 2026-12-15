/**
 * @file features/resume/completeness.ts
 * Re-exports profile completeness logic from the single source of truth at @/lib/profile/completeness.
 */

export {
  REQUIRED_SECTIONS,
  OPTIONAL_SECTIONS,
  APPLY_MIN_COMPLETENESS,
  isValidUrl,
  calculateDetailedCompleteness,
  calculateProfileCompleteness,
  checkUserProfileCompleteness,
  type RequiredSection,
  type OptionalSection,
  type ProfileSectionKey,
  type MissingProfileField,
  type DetailedCompleteness,
  type CompletenessInput,
} from "@/lib/profile/completeness";
