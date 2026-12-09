import type {
  CacheMode,
  NeedsReviewAction,
  ResolvedJevyConfig,
} from "../config.js";
import { ConfigError } from "../errors.js";
import { isRecord } from "../guards.js";
import {
  assertThresholds,
  DEFAULT_THRESHOLDS,
  type Thresholds,
} from "../verdict.js";
import { DEFAULT_CACHE_DIR, DEFAULT_MAIN_BRANCH } from "./defaults.js";
import {
  readBoolean,
  readEnum,
  readPlainString,
  readUnit,
  rejectUnknown,
} from "./read.js";

/**
 * Readers for `thresholds`, `cache`, `ci` and `toSatisfy`: how a verdict is
 * reached, where it is stored, and what a run does with it.
 */

const CACHE_MODES: readonly CacheMode[] = [
  "replay",
  "replay-or-query",
  "record",
];

const REVIEW_ACTIONS: readonly NeedsReviewAction[] = ["warn", "fail"];

export function readThresholds(value: unknown): Thresholds {
  if (value === undefined) return DEFAULT_THRESHOLDS;
  if (!isRecord(value)) throw new ConfigError("thresholds must be an object");
  rejectUnknown(value, ["pass", "fail"], "thresholds");
  const pass = readUnit(
    value["pass"] === undefined ? DEFAULT_THRESHOLDS.pass : value["pass"],
    "thresholds.pass",
  );
  const fail = readUnit(
    value["fail"] === undefined ? DEFAULT_THRESHOLDS.fail : value["fail"],
    "thresholds.fail",
  );
  const thresholds = { pass, fail };
  try {
    assertThresholds(thresholds);
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "invalid thresholds";
    throw new ConfigError(message);
  }
  return thresholds;
}

export function readCache(
  value: unknown,
  env: Readonly<Record<string, string | undefined>>,
): ResolvedJevyConfig["cache"] {
  if (value === undefined) {
    return { dir: DEFAULT_CACHE_DIR, mode: cacheModeFromEnv(env) };
  }
  if (!isRecord(value)) throw new ConfigError("cache must be an object");
  if (Object.hasOwn(value, "store")) {
    throw new ConfigError(
      "cache.store is not available yet. An external decision-cache store arrives in M2. Use cache.dir until then.",
    );
  }
  rejectUnknown(value, ["dir", "mode"], "cache");
  const dir =
    value["dir"] === undefined
      ? DEFAULT_CACHE_DIR
      : readPlainString(value["dir"], "cache.dir");
  const mode =
    value["mode"] === undefined
      ? cacheModeFromEnv(env)
      : readEnum(value["mode"], CACHE_MODES, "cache.mode");
  return { dir, mode };
}

function cacheModeFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): CacheMode {
  const ci = env["CI"];
  if (ci === undefined || ci === "" || ci === "0" || ci === "false") {
    return "record";
  }
  return "replay";
}

export function readCi(value: unknown): ResolvedJevyConfig["ci"] {
  const defaults: ResolvedJevyConfig["ci"] = {
    needsReview: { pr: "warn", main: "fail" },
    mainBranch: DEFAULT_MAIN_BRANCH,
  };
  if (value === undefined) return defaults;
  if (!isRecord(value)) throw new ConfigError("ci must be an object");
  rejectUnknown(value, ["needsReview", "mainBranch"], "ci");
  const mainBranch =
    value["mainBranch"] === undefined
      ? defaults.mainBranch
      : readPlainString(value["mainBranch"], "ci.mainBranch");
  const needsReview = readNeedsReview(
    value["needsReview"],
    defaults.needsReview,
  );
  return { needsReview, mainBranch };
}

function readNeedsReview(
  value: unknown,
  defaults: ResolvedJevyConfig["ci"]["needsReview"],
): ResolvedJevyConfig["ci"]["needsReview"] {
  if (value === undefined) return defaults;
  if (!isRecord(value))
    throw new ConfigError("ci.needsReview must be an object");
  rejectUnknown(value, ["pr", "main"], "ci.needsReview");
  return {
    pr:
      value["pr"] === undefined
        ? defaults.pr
        : readEnum(value["pr"], REVIEW_ACTIONS, "ci.needsReview.pr"),
    main:
      value["main"] === undefined
        ? defaults.main
        : readEnum(value["main"], REVIEW_ACTIONS, "ci.needsReview.main"),
  };
}

/**
 * Advisory unless the project says otherwise: until eval has calibrated the
 * thresholds (step 4), a verdict should not fail a build on its own.
 */
export function readToSatisfy(value: unknown): ResolvedJevyConfig["toSatisfy"] {
  if (value === undefined) return { blocking: false };
  if (!isRecord(value)) throw new ConfigError("toSatisfy must be an object");
  rejectUnknown(value, ["blocking"], "toSatisfy");
  const blocking = value["blocking"];
  return {
    blocking:
      blocking === undefined
        ? false
        : readBoolean(blocking, "toSatisfy.blocking"),
  };
}
