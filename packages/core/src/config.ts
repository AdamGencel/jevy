import { existsSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import type { LlmAdapter } from "./decider.js";
import { ConfigError } from "./errors.js";
import { isRecord } from "./guards.js";
import type { RedactRule } from "./redact.js";
import type { NormaliseOptions, NormaliseOverrides } from "./snapshot.js";
import type { Thresholds } from "./verdict.js";
import {
  assertChoiceAllowed,
  assertJevModel,
  isDeciderId,
  readDeciderChoice,
  readDeciders,
} from "./config/deciders.js";
import { CONFIG_FILENAMES } from "./config/defaults.js";
import { readGlobList, readGuard } from "./config/glob.js";
import {
  readCache,
  readCi,
  readThresholds,
  readToSatisfy,
} from "./config/policy.js";
import { readStringList, rejectUnknown } from "./config/read.js";
import {
  assertPlaceholdersSettle,
  readNormalise,
  readRedactRules,
} from "./config/rules.js";
import { readWeb3 } from "./config/web3.js";

// The config a project writes, the config Jevy resolves it to, and the five
// functions that turn one into the other. The readers for each key are in
// `config/`, one file per group of keys.

export * from "./config/defaults.js";
export { isMovingJevAlias } from "./config/deciders.js";

export type DeciderId = "jev" | "kev" | "llm";

export type CacheMode = "replay" | "replay-or-query" | "record";

export type NeedsReviewAction = "warn" | "fail";

export interface DeciderChoice {
  readonly use: DeciderId;
  readonly model?: string;
  readonly fallback: readonly DeciderId[];
}

export interface JevDeciderConfig {
  readonly apiKeyEnv?: string;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly allowMovingAlias?: boolean;
}

export interface KevDeciderConfig {
  readonly baseUrl?: string;
  readonly model?: string;
}

export interface LlmDeciderConfig {
  readonly adapter: LlmAdapter;
  readonly model?: string;
}

export interface Web3Config {
  readonly driver?: "mock" | "extension";
  readonly chain?:
    | { readonly id: number; readonly rpcUrlEnv: string }
    | { readonly fork: { readonly rpcUrlEnv: string } };
  readonly account?: { readonly privateKeyEnv: string };
  readonly policy?: string;
  readonly allowMainnetSigning?: boolean;
}

export interface JevyConfig {
  readonly decider?:
    | DeciderId
    | (Omit<DeciderChoice, "fallback"> & {
        readonly fallback?: readonly DeciderId[];
      });
  readonly deciders?: {
    readonly jev?: JevDeciderConfig;
    readonly kev?: KevDeciderConfig;
    readonly llm?: LlmDeciderConfig;
  };
  readonly thresholds?: { readonly pass?: number; readonly fail?: number };
  readonly cache?: {
    readonly dir?: string;
    readonly mode?: CacheMode;
  };
  readonly ci?: {
    readonly needsReview?: {
      readonly pr?: NeedsReviewAction;
      readonly main?: NeedsReviewAction;
    };
    readonly mainBranch?: string;
  };
  readonly redact?: readonly RedactRule[];
  readonly normalise?: NormaliseOverrides;
  readonly web3?: Web3Config;
  /**
   * Globs, relative to this file, that a coding agent must not change without
   * a person. The config itself, the decision cache and `web3.policy` are
   * always protected and need no entry.
   */
  readonly protect?: readonly string[];
  /**
   * The project's own check commands, for example `["pnpm lint", "pnpm test"]`.
   * `jevy hook stop` runs them before an agent may finish.
   */
  readonly checks?: readonly string[];
  readonly guard?: {
    /** Globs for the files `jevy guard` compares as tests. */
    readonly tests?: readonly string[];
  };
  readonly toSatisfy?: {
    /**
     * When true, a `fail` fails the test and `needs-review` follows
     * `ci.needsReview`. Defaults to false: verdicts are reported and the exit
     * code does not change. It is the one switch for the whole project; there
     * is no per-test switch, because a local `false` would quietly weaken a
     * test.
     */
    readonly blocking?: boolean;
  };
}

export interface ResolvedJevDecider {
  readonly model: string;
  readonly baseUrl: string;
  readonly apiKeyEnv: string;
  readonly allowMovingAlias: boolean;
}

export interface ResolvedKevDecider {
  readonly model: string;
  readonly baseUrl: string;
}

export interface ResolvedLlmDecider {
  readonly adapter: LlmAdapter;
  readonly model: string;
}

export interface ResolvedWeb3 {
  readonly driver: "mock" | "extension";
  readonly chain:
    | { readonly id: number; readonly rpcUrlEnv: string }
    | { readonly fork: { readonly rpcUrlEnv: string } }
    | null;
  readonly account: { readonly privateKeyEnv: string } | null;
  readonly policy: string | null;
  readonly allowMainnetSigning: boolean;
}

export interface ResolvedJevyConfig {
  readonly decider: DeciderChoice | null;
  readonly deciders: {
    readonly jev: ResolvedJevDecider;
    readonly kev: ResolvedKevDecider;
    readonly llm: ResolvedLlmDecider | null;
  };
  readonly thresholds: Thresholds;
  readonly cache: { readonly dir: string; readonly mode: CacheMode };
  readonly ci: {
    readonly needsReview: {
      readonly pr: NeedsReviewAction;
      readonly main: NeedsReviewAction;
    };
    readonly mainBranch: string;
  };
  readonly redact: readonly RedactRule[];
  readonly normalise: NormaliseOptions;
  readonly web3: ResolvedWeb3 | null;
  readonly protect: readonly string[];
  readonly checks: readonly string[];
  /** `tests` is null when the guard's built-in test globs apply. */
  readonly guard: { readonly tests: readonly string[] | null };
  readonly toSatisfy: { readonly blocking: boolean };
  readonly warnings: readonly string[];
}

export type DeciderSelection =
  | {
      readonly id: "jev";
      readonly model: string;
      readonly source: "project" | "override";
      readonly fallback: readonly DeciderId[];
      readonly baseUrl: string;
      readonly apiKeyEnv: string;
      readonly allowMovingAlias: boolean;
    }
  | {
      readonly id: "kev";
      readonly model: string;
      readonly source: "project" | "override";
      readonly fallback: readonly DeciderId[];
      readonly baseUrl: string;
    }
  | {
      readonly id: "llm";
      readonly model: string;
      readonly source: "project" | "override";
      readonly fallback: readonly DeciderId[];
      readonly adapter: LlmAdapter;
    };

export interface LoadConfigOptions {
  readonly cwd?: string;
  readonly path?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Identity helper so `jevy.config.ts` is type-checked. Validation runs at load. */
export function defineConfig(config: JevyConfig): JevyConfig {
  return config;
}

export function parseConfig(
  input: unknown,
  options?: { readonly env?: Readonly<Record<string, string | undefined>> },
): ResolvedJevyConfig {
  if (!isRecord(input)) {
    throw new ConfigError("Config must be an object");
  }
  rejectUnknown(input, [
    "decider",
    "deciders",
    "thresholds",
    "cache",
    "ci",
    "redact",
    "normalise",
    "web3",
    "protect",
    "checks",
    "guard",
    "toSatisfy",
  ]);

  const deciders = readDeciders(input["deciders"]);
  const decider = readDeciderChoice(input["decider"], deciders);
  const thresholds = readThresholds(input["thresholds"]);
  const cache = readCache(input["cache"], options?.env ?? process.env);
  const ci = readCi(input["ci"]);
  const redact = readRedactRules(input["redact"]);
  const normalise = readNormalise(input["normalise"]);
  assertPlaceholdersSettle(redact, normalise);
  const web3Result = readWeb3(input["web3"]);
  const protect = readGlobList(input["protect"], "protect") ?? [];
  const checks =
    input["checks"] === undefined
      ? []
      : readStringList(input["checks"], "checks");
  const guard = readGuard(input["guard"]);
  const toSatisfy = readToSatisfy(input["toSatisfy"]);

  const resolved: ResolvedJevyConfig = {
    decider,
    deciders,
    thresholds,
    cache,
    ci,
    redact,
    normalise,
    web3: web3Result.web3,
    protect,
    checks,
    guard,
    toSatisfy,
    warnings: web3Result.warnings,
  };
  assertChoiceAllowed(resolved);
  return resolved;
}

/**
 * Load `jevy.config.ts` (or `.mts`, `.js`, `.mjs`) from `cwd`.
 * The file is executed. A missing file is an error: there is no implicit
 * default config, because a hosted decider must be chosen explicitly.
 */
export async function loadConfig(
  options?: LoadConfigOptions,
): Promise<ResolvedJevyConfig> {
  const cwd = options?.cwd ?? process.cwd();
  const file = resolveConfigFile(cwd, options?.path);
  let imported: unknown;
  try {
    imported = await import(pathToFileURL(file).href);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : "unknown error";
    throw new ConfigError(`Could not load ${file}. ${detail}`);
  }
  if (!isRecord(imported)) {
    throw new ConfigError(`${file} did not export a config object`);
  }
  const exported = configExport(imported);
  if (typeof exported === "function") {
    throw new ConfigError(
      `${file} default-exports a function. Call defineConfig({ ... }) and export the result.`,
    );
  }
  if (exported === undefined) {
    throw new ConfigError(`${file} must default-export the config object`);
  }
  if (options?.env === undefined) return parseConfig(exported);
  return parseConfig(exported, { env: options.env });
}

/**
 * The config object a loaded module default-exports. A `jevy.config.ts` in a
 * CommonJS project is compiled to CommonJS (by Playwright in a test worker,
 * or by a bundler), and Node 22 hands it over as
 * `{ default: { __esModule: true, default: config } }`; Node 24 unwraps it
 * itself. Only a module marked `__esModule: true` is unwrapped, so a plain
 * `module.exports = { default: … }` is still read as written, and refused.
 */
export function configExport(
  imported: Readonly<Record<string, unknown>>,
): unknown {
  const exported = imported["default"];
  if (
    isRecord(exported) &&
    exported["__esModule"] === true &&
    Object.hasOwn(exported, "default")
  ) {
    return exported["default"];
  }
  return exported;
}

/**
 * Resolve the decider for a project, or for one test when `override` is set.
 * `decider: "kev"` in config and `selectDecider(config, "kev")` are the two
 * one-line switches. An override does not reuse the project's model pin or
 * fallback list. No network call is made.
 */
export function selectDecider(
  config: ResolvedJevyConfig,
  override?: string,
): DeciderSelection {
  if (override !== undefined && override.trim().length === 0) {
    throw new ConfigError("Decider override must be a non-empty id");
  }
  const source = override === undefined ? "project" : "override";
  const id = override ?? config.decider?.use;
  if (id === undefined) {
    throw new ConfigError(
      'No decider selected. Set decider: "kev" (or "jev" or "llm") in jevy.config.ts, or pass a per-test override.',
    );
  }
  if (!isDeciderId(id)) {
    throw new ConfigError(
      `Unknown decider "${id}". Expected "jev", "kev", or "llm".`,
    );
  }
  const project = config.decider;
  const modelOverride =
    project !== null && project.use === id ? project.model : undefined;
  const fallback = source === "project" ? (project?.fallback ?? []) : [];

  if (id === "jev") {
    const model = modelOverride ?? config.deciders.jev.model;
    assertJevModel(model, config.deciders.jev.allowMovingAlias, "decider");
    return {
      id,
      model,
      source,
      fallback,
      baseUrl: config.deciders.jev.baseUrl,
      apiKeyEnv: config.deciders.jev.apiKeyEnv,
      allowMovingAlias: config.deciders.jev.allowMovingAlias,
    };
  }
  if (id === "kev") {
    return {
      id,
      model: modelOverride ?? config.deciders.kev.model,
      source,
      fallback,
      baseUrl: config.deciders.kev.baseUrl,
    };
  }
  const llm = config.deciders.llm;
  if (llm === null) {
    throw new ConfigError(
      "decider is llm, but deciders.llm.adapter is not configured",
    );
  }
  return {
    id,
    model: modelOverride ?? llm.model,
    source,
    fallback,
    adapter: llm.adapter,
  };
}

/** Redact rules and normalisation from a loaded config, for hash and prepare. */
export function snapshotOptionsFromConfig(config: ResolvedJevyConfig): {
  readonly redact: readonly RedactRule[];
  readonly normalise: NormaliseOptions;
} {
  return { redact: config.redact, normalise: config.normalise };
}

function resolveConfigFile(cwd: string, explicit: string | undefined): string {
  if (explicit !== undefined) {
    const file = isAbsolute(explicit) ? explicit : resolve(cwd, explicit);
    if (!existsSync(file))
      throw new ConfigError(`Config file not found: ${file}`);
    return file;
  }
  for (const name of CONFIG_FILENAMES) {
    const file = resolve(cwd, name);
    if (existsSync(file)) return file;
  }
  throw new ConfigError(`No ${CONFIG_FILENAMES.join(", ")} found in ${cwd}`);
}
