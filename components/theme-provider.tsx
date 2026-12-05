"use client";

/**
 * @file components/theme-provider.tsx
 * Theme system for JobBuddy.
 *
 * A `dark` class is toggled on <html>, which is what the `@custom-variant dark`
 * in globals.css keys off. `dark` is the default so first-time visitors see the
 * dark brand theme until they pick a theme.
 *
 * The persisted theme and the OS preference are read through `useSyncExternalStore`
 * so the server and the hydration pass render the same value — no hydration
 * mismatch and no `setState` inside an effect.
 *
 * The no-flash script is injected with `useServerInsertedHTML`, which writes it
 * into the SSR stream *outside* the React tree. `next-themes` rendered the same
 * script as a React element, which React 19 flags with
 * "Encountered a script tag while rendering React component" on every load.
 */

import * as React from "react";
import { useServerInsertedHTML } from "next/navigation";

export type Theme = "light" | "dark" | "system";
type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "theme";
const DEFAULT_THEME: Theme = "dark";
const DARK_QUERY = "(prefers-color-scheme: dark)";
const DARK_CLASS = "dark";

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
}

/** Used when a component calls `useTheme` with no <ThemeProvider> above it. */
const FALLBACK_THEME: ThemeContextValue = {
  theme: DEFAULT_THEME,
  resolvedTheme: "light",
  setTheme: () => undefined,
};

const ThemeContext = React.createContext<ThemeContextValue>(FALLBACK_THEME);

/* ── External store: persisted theme ──────────────────────────────────────── */

const themeListeners = new Set<() => void>();

function readStoredTheme(): Theme {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === "light" || value === "dark" || value === "system") {
      return value;
    }
  } catch {
    /* localStorage can throw in private mode — fall through to the default. */
  }
  return DEFAULT_THEME;
}

function subscribeToTheme(listener: () => void) {
  themeListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    themeListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function getThemeSnapshot(): Theme {
  return readStoredTheme();
}

function getThemeServerSnapshot(): Theme {
  return DEFAULT_THEME;
}

/* ── External store: OS colour-scheme preference ──────────────────────────── */

function subscribeToSystem(listener: () => void) {
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function getSystemSnapshot(): ResolvedTheme {
  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

function getSystemServerSnapshot(): ResolvedTheme {
  return "light";
}

/* ── DOM application ──────────────────────────────────────────────────────── */

/**
 * Applies the resolved theme to <html>. `color-scheme` itself is declared in
 * globals.css (`:root` / `.dark`), so only the class needs to be flipped here.
 */
function applyTheme(resolved: ResolvedTheme, disableTransitions: boolean) {
  const root = document.documentElement;

  let removeGuard: (() => void) | null = null;
  if (disableTransitions) {
    const style = document.createElement("style");
    style.appendChild(
      document.createTextNode("*,*::before,*::after{transition:none!important}"),
    );
    document.head.appendChild(style);
    removeGuard = () => {
      // Force a reflow so the no-transition rule is honoured before it is removed.
      void document.body.offsetHeight;
      style.remove();
    };
  }

  root.classList.toggle(DARK_CLASS, resolved === "dark");
  removeGuard?.();
}

/**
 * Runs during HTML parse, before the first paint, to apply the saved theme and
 * avoid a flash of the wrong theme.
 */
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(
  STORAGE_KEY,
)})||${JSON.stringify(DEFAULT_THEME)};var d=t==="dark"||(t!=="light"&&window.matchMedia(${JSON.stringify(
  DARK_QUERY,
)}).matches);document.documentElement.classList.toggle(${JSON.stringify(
  DARK_CLASS,
)},d);}catch(e){}})();`;

/**
 * Dev-only cleanup for attributes injected into the DOM by browser extensions
 * and dev-tooling before React hydrates (e.g. Urban VPN Proxy adds
 * `bis_skin_checked` and `__processed_<uuid>__`; the Trae preview instruments
 * elements with `data-trae-ref`). These attributes are absent from our markup,
 * so React reports hydration mismatches that do not exist in our components.
 * Never shipped to production.
 */
const EXTENSION_ATTR_CLEANUP = `
(function () {
  var isInjected = function (name) {
    return (
      name === "bis_skin_checked" ||
      name.indexOf("__processed_") === 0 ||
      name.indexOf("data-trae-") === 0
    );
  };
  var strip = function (node) {
    if (!node || node.nodeType !== 1) return;
    for (var i = node.attributes.length - 1; i >= 0; i--) {
      if (isInjected(node.attributes[i].name)) {
        node.removeAttribute(node.attributes[i].name);
      }
    }
    for (var j = 0; j < node.children.length; j++) strip(node.children[j]);
  };
  strip(document.documentElement);
  var observer = new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var record = records[i];
      if (record.type === "attributes" && isInjected(record.attributeName)) {
        record.target.removeAttribute(record.attributeName);
      } else if (record.addedNodes) {
        for (var j = 0; j < record.addedNodes.length; j++) {
          strip(record.addedNodes[j]);
        }
      }
    }
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
  });
})();
`;

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = React.useSyncExternalStore(
    subscribeToTheme,
    getThemeSnapshot,
    getThemeServerSnapshot,
  );
  const system = React.useSyncExternalStore(
    subscribeToSystem,
    getSystemSnapshot,
    getSystemServerSnapshot,
  );

  // Both scripts run before the first paint but live outside the React tree, so
  // React never sees a <script> element while rendering on the client. The ref
  // guard keeps a single copy: React registers the callback on every SSR render
  // pass, which would otherwise emit the same script several times.
  const didInsertScripts = React.useRef(false);
  useServerInsertedHTML(() => {
    if (didInsertScripts.current) return null;
    didInsertScripts.current = true;
    return (
      <>
        <script
          key="theme-init"
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        {process.env.NODE_ENV !== "production" && (
          <script
            key="extension-attr-cleanup"
            dangerouslySetInnerHTML={{ __html: EXTENSION_ATTR_CLEANUP }}
          />
        )}
      </>
    );
  });

  const resolvedTheme: ResolvedTheme = theme === "system" ? system : theme;

  // The init script already applied the theme during parse; skip the first run
  // so hydration does not briefly revert to the server snapshot's value.
  const appliedTheme = React.useRef<ResolvedTheme | null>(null);
  React.useEffect(() => {
    const previous = appliedTheme.current;
    appliedTheme.current = resolvedTheme;
    if (previous === null || previous === resolvedTheme) return;
    applyTheme(resolvedTheme, true);
  }, [resolvedTheme]);

  const setTheme = React.useCallback((next: Theme) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* Ignore storage failures; the in-memory theme still updates. */
    }
    for (const listener of themeListeners) listener();
  }, []);

  const value = React.useMemo<ThemeContextValue>(
    () => ({ theme, resolvedTheme, setTheme }),
    [theme, resolvedTheme, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return React.useContext(ThemeContext);
}
