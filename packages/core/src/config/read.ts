import { ConfigError } from "../errors.js";
import { redactText } from "../redact.js";

/**
 * Readers for one plain value, shared by the readers of every config key. Each
 * throws a `ConfigError` that names the path of the value it refused.
 */

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function readEnvName(value: unknown, path: string): string {
  const name = readPlainString(value, path);
  if (!ENV_NAME.test(name)) {
    throw new ConfigError(
      `${path} must be an environment variable name, not the secret itself`,
    );
  }
  return name;
}

export function readPlainString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ConfigError(`${path} must be a non-empty string`);
  }
  assertNoSecret(value, path);
  return value;
}

function assertNoSecret(value: string, path: string): void {
  if (redactText(value) !== collapseForCompare(value)) {
    throw new ConfigError(
      `${path} looks like it contains a secret or personal data. Read keys from environment variables such as TYPESAFE_API_KEY.`,
    );
  }
}

function collapseForCompare(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}

export function readBoolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") {
    throw new ConfigError(`${path} must be a boolean`);
  }
  return value;
}

export function readUnit(value: unknown, path: string): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  ) {
    throw new ConfigError(`${path} must be a finite number from 0 to 1`);
  }
  return value;
}

export function readStringList(
  value: unknown,
  path: string,
): readonly string[] {
  if (!Array.isArray(value)) throw new ConfigError(`${path} must be an array`);
  return value.map((entry, index) =>
    readPlainString(entry, `${path}[${String(index)}]`),
  );
}

export function readEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  path: string,
): T {
  if (typeof value !== "string" || !isOneOf(value, allowed)) {
    throw new ConfigError(`${path} must be one of: ${allowed.join(", ")}`);
  }
  return value;
}

function isOneOf<T extends string>(
  value: string,
  allowed: readonly T[],
): value is T {
  for (const entry of allowed) {
    if (entry === value) return true;
  }
  return false;
}

export function rejectUnknown(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path?: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length === 0) return;
  const where = path === undefined ? "config" : path;
  throw new ConfigError(`${where} has unknown keys: ${unknown.join(", ")}`);
}
