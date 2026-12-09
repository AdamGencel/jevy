import type { ConfigSettings } from "../../guard/config-source.js";
import { GuardError } from "../../guard/errors.js";
import type { HookDeps } from "../deps.js";
import type { HookInput } from "../input.js";
import { messageOf, printable } from "../text.js";

/**
 * What one run of `jevy hook stop` works with: its options, the failures it
 * finds, and the progress its stages share.
 */

export interface StopOptions {
  readonly base: string | undefined;
  readonly timeoutSeconds: number;
  readonly deadlineSeconds: number;
  readonly cwd: string | undefined;
}

/** One thing that stands between the agent and "done". */
export interface Failure {
  /**
   * What failed, without the output: the same failure has the same keys on
   * the next attempt, which is how the hook knows the agent is stuck.
   */
  readonly keys: readonly string[];
  /** For the agent: what failed, in a line or a short paragraph. */
  readonly headline: string;
  /**
   * For the agent: the output or the list that says why, written to fit in
   * `room` characters. Null when the headline says it all.
   */
  readonly body: ((room: number) => string) | null;
  /** For the person: one line per thing that failed. */
  readonly brief: readonly string[];
  /**
   * True for a failed check. A project can list any number of checks, so
   * when room is short the other failures, which are few, are shown first.
   */
  readonly bulk?: true;
}

export function plain(
  key: string,
  headline: string,
  brief: string = headline,
): Failure {
  return { keys: [key], headline, body: null, brief: [brief] };
}

/**
 * A failure for something thrown. A `GuardError` is a message written for
 * the reader and is shown as it is; anything else is an accident in the
 * hook, and says so.
 */
export function thrownFailure(error: unknown): Failure {
  const message = printable(messageOf(error));
  return error instanceof GuardError
    ? plain(`error:${message}`, message)
    : plain(
        `error:${message}`,
        `The hook itself failed: ${message}`,
        `the hook itself failed: ${message}`,
      );
}

export interface Config {
  /** The config's file name, for messages. */
  readonly path: string;
  readonly settings: ConfigSettings;
}

/** True when `key` is written in the config but cannot be read as a literal. */
export function unreadable(config: Config, key: string): boolean {
  const lost = config.settings.unreadable;
  return lost.includes("*") || lost.includes(key);
}

/** The commit a session is compared with, as far as the hook knows it. */
export type Baseline =
  /** Nothing was recorded: the hook compares as it did before it kept a record. */
  | { readonly kind: "none" }
  | { readonly kind: "commit"; readonly commit: string }
  /** A record exists and cannot be used, which is a failure in itself. */
  | { readonly kind: "lost"; readonly failure: Failure };

/** What the hook reads of one guard finding. */
export interface GuardFinding {
  readonly kind: string;
  readonly file: string;
  readonly test: string | null;
  readonly line: number | null;
  readonly message: string;
}

/** A finding and the comparisons that reported it. */
export interface Reported {
  readonly finding: GuardFinding;
  readonly since: Set<string>;
}

/**
 * What the hook has learnt so far. The stages write what they find here as
 * they find it, and nothing is handed back at the end: when the deadline
 * passes the work is abandoned mid-way, and this is all there is to report.
 */
export interface Progress {
  input: HookInput | null;
  /** What the hook is doing now, as the rest of "while it was ...". */
  doing: string;
  readonly failures: Failure[];
  /** True once the config has been read, so the checks are known. */
  configRead: boolean;
  /** Check commands that have not finished, in order. */
  unfinished: readonly string[];
  /** True while the first of `unfinished` is running. */
  running: boolean;
  /** True once every guard comparison has answered. */
  guardDone: boolean;
  /** True once the config has been compared with the start of the session. */
  configCompared: boolean;
  /**
   * The guard's weakening findings so far, by finding. They become one
   * failure when the last comparison has answered, or when time runs out.
   */
  readonly reported: Map<string, Reported>;
}

/** Everything one run of the hook works with. */
export interface Run {
  readonly projectDir: string;
  readonly options: StopOptions;
  readonly deps: HookDeps;
  /** Aborts when the deadline passes; nothing new is started after that. */
  readonly signal: AbortSignal;
  readonly progress: Progress;
  readonly config: Config | null;
  readonly baseline: Baseline;
}

/**
 * Whether the deadline has passed. Asked again after every wait, through a
 * function: the answer changes while the hook waits, which a property read
 * twice in a row does not tell the type checker.
 */
export function timeIsUp(run: Run): boolean {
  return run.signal.aborted;
}

export function shortHash(commit: string): string {
  return commit.slice(0, 7);
}
