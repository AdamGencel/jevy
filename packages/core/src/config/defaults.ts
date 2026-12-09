/** The file names and default values of a Jevy config. `config.ts` exports them all. */

export const CONFIG_FILENAMES = [
  "jevy.config.ts",
  "jevy.config.mts",
  "jevy.config.js",
  "jevy.config.mjs",
] as const;

export const DEFAULT_JEV_MODEL = "jev-1.14.0";

export const DEFAULT_KEV_MODEL = "kev-4b@v1.0";

export const DEFAULT_JEV_BASE_URL = "https://api.typesafe.ai";

export const DEFAULT_KEV_BASE_URL = "http://127.0.0.1:8009";

export const DEFAULT_JEV_API_KEY_ENV = "TYPESAFE_API_KEY";

export const DEFAULT_CACHE_DIR = ".jevy/decisions";

export const DEFAULT_MAIN_BRANCH = "main";

/**
 * Hosts a Jev client may call. The official API, OpenRouter's System One
 * base (the SDK appends `/v1/systemone`), and Vercel AI Gateway's
 * TypeSafe-compatible base. Anything else is rejected. Kev is separate:
 * its URL is user-declared.
 */
export const JEV_ALLOWED_BASE_URLS: readonly string[] = [
  DEFAULT_JEV_BASE_URL,
  "https://openrouter.ai/api",
  "https://ai-gateway.vercel.sh/typesafe",
];

export const MOVING_JEV_ALIASES: readonly string[] = [
  "jev-latest",
  "jev-preview",
];
