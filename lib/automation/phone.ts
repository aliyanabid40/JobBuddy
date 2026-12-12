/**
 * @file lib/automation/phone.ts
 * Country dial-code aware phone normalization for the apply pipeline.
 *
 * ATS forms pair a tel input with a country selector that often defaults to a
 * different country (e.g. US +1). A national number stored in the profile
 * ("03488216777") overflows that default ("too long"). Normalizing to E.164
 * ("+923488216717") lets the intl-tel widget select the right country and
 * accept the national digits.
 */

export interface DialCountry {
  iso2: string;
  dial: string;
  name: string;
  aliases?: string[];
}

export const DIAL_COUNTRIES: readonly DialCountry[] = [
  { iso2: "PK", dial: "92", name: "Pakistan", aliases: ["pk", "punjab", "lahore", "karachi", "islamabad"] },
  { iso2: "IN", dial: "91", name: "India", aliases: ["mumbai", "delhi", "bangalore"] },
  { iso2: "US", dial: "1", name: "United States", aliases: ["usa", "united states of america"] },
  { iso2: "CA", dial: "1", name: "Canada" },
  { iso2: "GB", dial: "44", name: "United Kingdom", aliases: ["uk", "england", "scotland", "britain"] },
  { iso2: "AE", dial: "971", name: "United Arab Emirates", aliases: ["uae", "dubai", "abu dhabi"] },
  { iso2: "SA", dial: "966", name: "Saudi Arabia", aliases: ["ksa", "riyadh", "jeddah"] },
  { iso2: "QA", dial: "974", name: "Qatar", aliases: ["doha"] },
  { iso2: "KW", dial: "965", name: "Kuwait" },
  { iso2: "AU", dial: "61", name: "Australia", aliases: ["sydney", "melbourne"] },
  { iso2: "DE", dial: "49", name: "Germany" },
  { iso2: "FR", dial: "33", name: "France" },
  { iso2: "ES", dial: "34", name: "Spain" },
  { iso2: "IT", dial: "39", name: "Italy" },
  { iso2: "NL", dial: "31", name: "Netherlands" },
  { iso2: "SE", dial: "46", name: "Sweden" },
  { iso2: "SG", dial: "65", name: "Singapore" },
  { iso2: "MY", dial: "60", name: "Malaysia" },
  { iso2: "BD", dial: "880", name: "Bangladesh", aliases: ["dhaka"] },
  { iso2: "NG", dial: "234", name: "Nigeria", aliases: ["lagos"] },
  { iso2: "ZA", dial: "27", name: "South Africa" },
  { iso2: "EG", dial: "20", name: "Egypt", aliases: ["cairo"] },
  { iso2: "TR", dial: "90", name: "Turkey", aliases: ["turkiye", "istanbul"] },
  { iso2: "ID", dial: "62", name: "Indonesia" },
  { iso2: "PH", dial: "63", name: "Philippines", aliases: ["manila"] },
  { iso2: "CN", dial: "86", name: "China" },
  { iso2: "JP", dial: "81", name: "Japan", aliases: ["tokyo"] },
  { iso2: "BR", dial: "55", name: "Brazil" },
];

function digitsOnly(value: string): string {
  return value.replace(/\D+/g, "");
}

/** Longest-dial-code match for an international digit string ("923488216717"). */
export function countryFromDial(digits: string): DialCountry | null {
  let best: DialCountry | null = null;
  for (const country of DIAL_COUNTRIES) {
    if (digits.startsWith(country.dial) && (!best || country.dial.length > best.dial.length)) {
      best = country;
    }
  }
  return best;
}

/** Infer a country from a free-text address / location ("Lahore, Punjab, Pakistan"). */
export function inferCountryFromLocation(location?: string | null): DialCountry | null {
  if (!location) return null;
  const norm = ` ${location.toLowerCase()} `;
  let best: DialCountry | null = null;
  for (const country of DIAL_COUNTRIES) {
    for (const name of [country.name.toLowerCase(), ...(country.aliases ?? [])]) {
      if (new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(norm)) {
        if (!best || country.dial.length > best.dial.length) best = country;
        break;
      }
    }
  }
  return best;
}

export interface NormalizedPhone {
  /** Value to type: E.164, or the original international string when already prefixed. */
  e164: string | null;
  country: DialCountry | null;
  /** National digits with the trunk zero stripped. */
  national: string;
  /** True when the number is national and no country could be inferred — ask the user. */
  needsCountry: boolean;
  reason: string;
}

/**
 * Normalize a stored phone value for typing. A number that already carries an
 * international prefix ("+" / "00") is kept AS-IS (formatting preserved, since
 * the tel widget/read-back compares digits anyway). A national number is
 * prefixed with the inferred/default country's dial code as E.164, otherwise
 * flagged `needsCountry` so the run can ask the user.
 */
export function normalizePhone(
  raw: string,
  opts: { location?: string | null; defaultCountry?: DialCountry | null } = {}
): NormalizedPhone {
  const trimmed = (raw ?? "").trim();
  const digits = digitsOnly(trimmed);
  if (!digits) {
    return { e164: null, country: null, national: "", needsCountry: false, reason: "empty" };
  }
  if (trimmed.startsWith("+")) {
    const country = countryFromDial(digits);
    return {
      e164: trimmed,
      country,
      national: country ? digits.slice(country.dial.length) : digits,
      needsCountry: false,
      reason: "already_e164",
    };
  }
  if (trimmed.startsWith("00")) {
    const intl = trimmed.replace(/^00/, "");
    const country = countryFromDial(digits.replace(/^00/, ""));
    return {
      e164: `+${intl}`,
      country,
      national: country ? digits.replace(/^00/, "").slice(country.dial.length) : digits,
      needsCountry: false,
      reason: "international_prefix",
    };
  }
  const national = digits.replace(/^0+/, "");
  const country = opts.defaultCountry ?? inferCountryFromLocation(opts.location);
  if (!country) {
    return { e164: null, country: null, national, needsCountry: true, reason: "country_unknown" };
  }
  return {
    e164: `+${country.dial}${national}`,
    country,
    national,
    needsCountry: false,
    reason: "national_with_country",
  };
}
