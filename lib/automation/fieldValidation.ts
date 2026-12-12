/**
 * @file lib/automation/fieldValidation.ts
 * Read INLINE field validation errors from the live form so the agent can
 * RECOGNISE a message like "The phone number is too long" and react, instead
 * of typing a value, seeing a red error, and getting stuck.
 */

import type { ObservablePage } from "./browserLayer.ts";

export type ValidationErrorKind =
  | "too_long"
  | "too_short"
  | "phone"
  | "email"
  | "invalid_format"
  | "invalid_value"
  | "required"
  | "unknown";

export interface FieldValidationError {
  fieldKey: string | null;
  selector: string | null;
  message: string;
  kind: ValidationErrorKind;
}

const MAX_LEN = 400;

/** Classify a human-readable validation message into a recovery-relevant kind. */
export function classifyValidationMessage(message: string): ValidationErrorKind {
  const m = (message || "").toLowerCase();
  if (/too (long|many)|maximum|max length|exceed/.test(m)) return "too_long";
  if (/too (short|few)|minimum|at least \d/.test(m)) return "too_short";
  if (/phone|mobile|telephone|\+?\d{6,}/.test(m) && /invalid|incorrect|valid/.test(m)) return "phone";
  if (/email|e-mail/.test(m) && /invalid|valid|format/.test(m)) return "email";
  if (/invalid|incorrect|not valid|wrong format|enter a valid|must be/.test(m)) {
    return /format|valid/.test(m) ? "invalid_format" : "invalid_value";
  }
  if (/required|cannot be (blank|empty)|this field is required/.test(m)) return "required";
  return "unknown";
}

/**
 * Read inline field errors from the page. Defender-safe: any DOM access that
 * throws (or a mock page) yields an empty list rather than crashing the run.
 */
export async function readFieldValidationErrors(
  page: ObservablePage,
  fields: Array<{ key: string; selector?: string | null }>
): Promise<FieldValidationError[]> {
  try {
    const raw = await page.evaluate(
      ({ flds, maxLen }) => {
        const out: Array<{ fieldKey: string | null; selector: string | null; message: string }> = [];
        const seen = new Set<string>();
        const push = (fieldKey: string | null, selector: string | null, message: string) => {
          const msg = (message || "").replace(/\s+/g, " ").trim().slice(0, maxLen);
          if (!msg) return;
          const k = `${selector ?? ""}|${msg}`;
          if (seen.has(k)) return;
          seen.add(k);
          out.push({ fieldKey, selector, message: msg });
        };

        for (const f of flds) {
          if (!f.selector) continue;
          const el = document.querySelector(f.selector);
          if (!el) continue;
          const getAttr = (n: string) => (el.getAttribute ? el.getAttribute(n) : null);
          let message = "";
          const described = getAttr("aria-describedby");
          if (described && typeof document.getElementById === "function") {
            message = document.getElementById(described)?.textContent ?? "";
          }
          if (!message) {
            const container = el.closest ? el.closest("div,fieldset,li,form") : null;
            const errNode = container?.querySelector?.(
              ".error,.error-message,.field-error,.help-block,[role=alert],[data-error]"
            );
            if (errNode) message = errNode.textContent ?? "";
          }
          if (getAttr("aria-invalid") === "true" || message) {
            push(f.key, f.selector, message || "invalid");
          }
        }

        const alerts = document.querySelectorAll?.("[role=alert],.error-message,.form-error,.alert-danger") ?? [];
        for (const node of Array.from(alerts)) {
          // Guard against broad selectors (and simplified test mocks) matching
          // ordinary nodes: only accept nodes that are genuinely error/alert.
          const role = node.getAttribute?.("role");
          const cls = `${node.getAttribute?.("class") ?? ""} ${node.className ?? ""}`;
          if (role === "alert" || /error|invalid|alert-danger|help-block/i.test(cls)) {
            push(null, null, node.textContent ?? "");
          }
        }
        return out;
      },
      { flds: fields, maxLen: MAX_LEN }
    );

    return raw
      .filter((r) => r.message.length > 0)
      .map((r) => ({ ...r, kind: classifyValidationMessage(r.message) }));
  } catch {
    return [];
  }
}
