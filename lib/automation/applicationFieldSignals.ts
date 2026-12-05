import type { DetectedPlatform } from "../automation-types.ts";

export interface ApplicationFieldSignal {
  type: string;
  label: string;
  name: string;
  placeholder: string;
  ariaLabel: string;
  autocomplete: string;
}

const APPLICATION_FIELD_PATTERN =
  /\b(first name|last name|full name|email|phone|tel|resume|curriculum vitae|cover letter|linkedin|github|portfolio|website|location|address|city|country|work authorization|visa|sponsor|salary|compensation|start date|availability|gender|ethnicity|race|veteran|disability|years of experience)\b/i;
const JOB_FILTER_PATTERN =
  /\b(search|filter|department|departments|locations|job title|keyword|sort)\b/i;
const PLATFORM_HOSTS: Record<DetectedPlatform, readonly string[]> = {
  greenhouse: ["greenhouse.io"],
  lever: ["lever.co"],
  workable: ["workable.com"],
  wellfound: ["wellfound.com", "angel.co"],
  unsupported: [],
};

export function isApplicationFieldSignal(field: ApplicationFieldSignal): boolean {
  const descriptor = [
    field.type,
    field.label,
    field.name,
    field.placeholder,
    field.ariaLabel,
    field.autocomplete,
  ].join(" ");
  return (
    field.type.toLowerCase() !== "search" &&
    !JOB_FILTER_PATTERN.test(descriptor) &&
    APPLICATION_FIELD_PATTERN.test(descriptor)
  );
}

export function isExpectedPlatformHost(
  platform: DetectedPlatform,
  url: string
): boolean {
  const hosts = PLATFORM_HOSTS[platform];
  if (hosts.length === 0) return true;
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}
