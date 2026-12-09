import type {
  DeciderChoice,
  DeciderId,
  ResolvedJevDecider,
  ResolvedJevyConfig,
  ResolvedKevDecider,
  ResolvedLlmDecider,
} from "../config.js";
import type { LlmAdapter } from "../decider.js";
import { ConfigError } from "../errors.js";
import { isRecord } from "../guards.js";
import {
  DEFAULT_JEV_API_KEY_ENV,
  DEFAULT_JEV_BASE_URL,
  DEFAULT_JEV_MODEL,
  DEFAULT_KEV_BASE_URL,
  DEFAULT_KEV_MODEL,
  JEV_ALLOWED_BASE_URLS,
  MOVING_JEV_ALIASES,
} from "./defaults.js";
import {
  readBoolean,
  readEnvName,
  readPlainString,
  rejectUnknown,
} from "./read.js";

/** Readers for `decider` and `deciders`: which decider answers, and how each is set up. */

const DECIDER_IDS: readonly DeciderId[] = ["jev", "kev", "llm"];

export function isMovingJevAlias(model: string): boolean {
  const leaf = model.split("/").pop() ?? model;
  const bare = leaf.startsWith("~") ? leaf.slice(1) : leaf;
  return MOVING_JEV_ALIASES.includes(bare);
}

export function assertJevModel(
  model: string,
  allowMovingAlias: boolean,
  path: string,
): void {
  if (allowMovingAlias || !isMovingJevAlias(model)) return;
  throw new ConfigError(
    `${path} model "${model}" is a moving alias. Pin a model such as ${DEFAULT_JEV_MODEL}, or set deciders.jev.allowMovingAlias to true.`,
  );
}

export function assertChoiceAllowed(config: ResolvedJevyConfig): void {
  if (config.decider === null) return;
  if (config.decider.use === "llm" && config.deciders.llm === null) {
    throw new ConfigError(
      "decider is llm, but deciders.llm.adapter is not configured",
    );
  }
  if (config.decider.use === "jev") {
    const model = config.decider.model ?? config.deciders.jev.model;
    assertJevModel(model, config.deciders.jev.allowMovingAlias, "decider");
  }
  for (const id of config.decider.fallback) {
    if (id === "llm" && config.deciders.llm === null) {
      throw new ConfigError(
        "decider.fallback includes llm, but deciders.llm.adapter is not configured",
      );
    }
  }
}

export function readDeciderChoice(
  value: unknown,
  deciders: ResolvedJevyConfig["deciders"],
): DeciderChoice | null {
  if (value === undefined) return null;
  if (typeof value === "string") {
    return { use: readDeciderId(value, "decider"), fallback: [] };
  }
  if (!isRecord(value)) {
    throw new ConfigError(
      'decider must be "jev", "kev", "llm", or { use, model?, fallback? }',
    );
  }
  rejectUnknown(value, ["use", "model", "fallback"], "decider");
  if (typeof value["use"] !== "string") {
    throw new ConfigError("decider.use is required");
  }
  const use = readDeciderId(value["use"], "decider.use");
  const model =
    value["model"] === undefined
      ? undefined
      : readPinnedModel(value["model"], "decider.model");
  const fallback = readFallback(value["fallback"], use);
  if (use === "llm" && deciders.llm === null) {
    throw new ConfigError(
      "decider.use is llm, but deciders.llm.adapter is not configured",
    );
  }
  if (model === undefined) return { use, fallback };
  return { use, model, fallback };
}

export function readDeciders(value: unknown): ResolvedJevyConfig["deciders"] {
  if (value === undefined) {
    return { jev: defaultJev(), kev: defaultKev(), llm: null };
  }
  if (!isRecord(value)) throw new ConfigError("deciders must be an object");
  rejectUnknown(value, ["jev", "kev", "llm"], "deciders");
  return {
    jev: readJev(value["jev"]),
    kev: readKev(value["kev"]),
    llm: readLlm(value["llm"]),
  };
}

function defaultJev(): ResolvedJevDecider {
  return {
    model: DEFAULT_JEV_MODEL,
    baseUrl: DEFAULT_JEV_BASE_URL,
    apiKeyEnv: DEFAULT_JEV_API_KEY_ENV,
    allowMovingAlias: false,
  };
}

function defaultKev(): ResolvedKevDecider {
  return { model: DEFAULT_KEV_MODEL, baseUrl: DEFAULT_KEV_BASE_URL };
}

function readJev(value: unknown): ResolvedJevDecider {
  const base = defaultJev();
  if (value === undefined) return base;
  if (!isRecord(value)) throw new ConfigError("deciders.jev must be an object");
  rejectUnknown(
    value,
    ["apiKeyEnv", "model", "baseUrl", "allowMovingAlias"],
    "deciders.jev",
  );
  const model =
    value["model"] === undefined
      ? base.model
      : readPinnedModel(value["model"], "deciders.jev.model");
  const baseUrl =
    value["baseUrl"] === undefined
      ? base.baseUrl
      : readJevBaseUrl(value["baseUrl"]);
  const apiKeyEnv =
    value["apiKeyEnv"] === undefined
      ? base.apiKeyEnv
      : readEnvName(value["apiKeyEnv"], "deciders.jev.apiKeyEnv");
  const allowMovingAlias =
    value["allowMovingAlias"] === undefined
      ? false
      : readBoolean(value["allowMovingAlias"], "deciders.jev.allowMovingAlias");
  assertJevModel(model, allowMovingAlias, "deciders.jev.model");
  return { model, baseUrl, apiKeyEnv, allowMovingAlias };
}

function readKev(value: unknown): ResolvedKevDecider {
  const base = defaultKev();
  if (value === undefined) return base;
  if (!isRecord(value)) throw new ConfigError("deciders.kev must be an object");
  rejectUnknown(value, ["baseUrl", "model"], "deciders.kev");
  const model =
    value["model"] === undefined
      ? base.model
      : readPinnedModel(value["model"], "deciders.kev.model");
  const baseUrl =
    value["baseUrl"] === undefined
      ? base.baseUrl
      : readKevBaseUrl(value["baseUrl"]);
  return { model, baseUrl };
}

function readLlm(value: unknown): ResolvedLlmDecider | null {
  if (value === undefined) return null;
  if (!isRecord(value)) throw new ConfigError("deciders.llm must be an object");
  rejectUnknown(value, ["adapter", "model"], "deciders.llm");
  if (value["adapter"] === undefined) {
    throw new ConfigError("deciders.llm.adapter is required");
  }
  const adapter = readAdapter(value["adapter"]);
  if (value["model"] === undefined) {
    throw new ConfigError(
      "deciders.llm.model is required so the model pin is explicit",
    );
  }
  const model = readPinnedModel(value["model"], "deciders.llm.model");
  return { adapter, model };
}

function readAdapter(value: unknown): LlmAdapter {
  if (!isRecord(value) || typeof value["complete"] !== "function") {
    throw new ConfigError(
      "deciders.llm.adapter must be an object with a complete() function",
    );
  }
  const method = value["complete"] as (
    this: object,
    prompt: string,
    jsonSchema: object,
  ) => unknown;
  const target = value;
  return {
    complete(prompt: string, jsonSchema: object): Promise<unknown> {
      return Promise.resolve(method.call(target, prompt, jsonSchema));
    },
  };
}

function readFallback(value: unknown, use: DeciderId): readonly DeciderId[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new ConfigError("decider.fallback must be an array of decider ids");
  }
  const fallback = value.map((entry) =>
    readDeciderId(entry, "decider.fallback"),
  );
  if (fallback.includes(use)) {
    throw new ConfigError(
      "decider.fallback must not include the selected decider",
    );
  }
  if (new Set(fallback).size !== fallback.length) {
    throw new ConfigError("decider.fallback contains a duplicate id");
  }
  return fallback;
}

function readDeciderId(value: unknown, path: string): DeciderId {
  if (typeof value !== "string" || !isDeciderId(value)) {
    throw new ConfigError(`${path} must be "jev", "kev", or "llm"`);
  }
  return value;
}

export function isDeciderId(value: string): value is DeciderId {
  return (DECIDER_IDS as readonly string[]).includes(value);
}

function readPinnedModel(value: unknown, path: string): string {
  const model = readPlainString(value, path);
  if (/\s/.test(model)) {
    throw new ConfigError(`${path} must be a model id without whitespace`);
  }
  return model;
}

function readJevBaseUrl(value: unknown): string {
  const raw = readPlainString(value, "deciders.jev.baseUrl");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError("deciders.jev.baseUrl is not a valid URL");
  }
  if (url.protocol !== "https:") {
    throw new ConfigError("deciders.jev.baseUrl must use https");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigError("deciders.jev.baseUrl must not contain credentials");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new ConfigError(
      "deciders.jev.baseUrl must not contain a query or hash",
    );
  }
  const normalised = normaliseBaseUrl(url);
  if (!JEV_ALLOWED_BASE_URLS.includes(normalised)) {
    throw new ConfigError(
      `deciders.jev.baseUrl is not on the allow-list (${JEV_ALLOWED_BASE_URLS.join(", ")}). Look-alike Jev hosts are rejected.`,
    );
  }
  return normalised;
}

function readKevBaseUrl(value: unknown): string {
  const raw = readPlainString(value, "deciders.kev.baseUrl");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError("deciders.kev.baseUrl is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError("deciders.kev.baseUrl must use http or https");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigError("deciders.kev.baseUrl must not contain credentials");
  }
  if (url.hostname === "") {
    throw new ConfigError("deciders.kev.baseUrl is missing a host");
  }
  return normaliseBaseUrl(url);
}

function normaliseBaseUrl(url: URL): string {
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}
