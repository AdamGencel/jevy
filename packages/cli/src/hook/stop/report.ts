import type { CliResult } from "../../cli.js";
import { CHAIN_LIMIT, SAME_FAILURE_LIMIT } from "../state.js";
import {
  clip,
  clipPath,
  indent,
  printable,
  printableLines,
  tail,
} from "../text.js";
import type { Failure, GuardFinding } from "./run.js";

/**
 * How `jevy hook stop` words its answer: the reason for the agent when it
 * blocks, the message for the person when it lets go, and every size limit
 * the two are cut to.
 */

/** Findings listed in a reason; the rest are counted. */
export const MAX_FINDINGS = 20;

/** Fewer findings than this are never listed while there is any room at all. */
const MIN_FINDINGS = 3;

/*
 * Widths, in characters. A file name, a test title and a command come from
 * the repository and can be thousands of characters long. One such line
 * would push every other line out of a message that has a size limit, so
 * each part is cut to a width that still tells a person which one it is.
 */
const MAX_FILE = 200;

const MAX_KIND = 60;

export const MAX_TITLE = 120;

/** A guard message is one line of the reason, not a paragraph. */
const MAX_MESSAGE = 300;

export const MAX_COMMAND = 200;

const MAX_HEADLINE = 700;

/** One line of the message to the person. */
export const MAX_BRIEF = 240;

const BRIEF_FILE = 120;

const BRIEF_TITLE = 60;

export const BRIEF_COMMAND = 160;

/**
 * Claude Code cuts `systemMessage` at 10,000 characters. Staying under it
 * keeps the cut ours, with a count of what was left out.
 */
const MAX_SYSTEM_MESSAGE = 9000;

/**
 * The reason on stderr goes into the agent's context every time the hook
 * blocks. The same bound keeps it readable there.
 */
const MAX_REASON = 9000;

/** The end of a check's output shown to the agent, when there is room. */
const OUTPUT_TAIL = { lines: 40, chars: 4000 } as const;

/** Less output than this says nothing; the room goes to something else. */
const MIN_OUTPUT = 120;

const OUTPUT_LEFT_OUT = "  (output left out to keep this short)";

/**
 * The part of the room for bodies that the few failures that are not checks
 * may take before the checks' output gets any.
 */
const LIST_SHARE = 0.6;

const CLOSING =
  "Fix the cause. Do not weaken, skip or delete a test, and do not edit a protected path, to get past this check.";

/** The end of a check's output, in as much room as there is. */
export function outputBody(output: string): (room: number) => string {
  return (room) => {
    // The indent and the cut marker come on top of the output itself.
    const chars = Math.min(OUTPUT_TAIL.chars, room - 110);
    if (chars < MIN_OUTPUT) {
      return room < OUTPUT_LEFT_OUT.length ? "" : OUTPUT_LEFT_OUT;
    }
    // Escaped before it is cut, so that the limit counts what is shown.
    const shown = tail(printableLines(output), {
      lines: OUTPUT_TAIL.lines,
      chars,
    });
    return indent(shown === "" ? "(no output)" : shown);
  };
}

/** One line for the agent. The file and the kind come first and are never cut off. */
export function findingLine(finding: GuardFinding): string {
  const where = finding.line === null ? "" : `, line ${String(finding.line)}`;
  const test =
    finding.test === null ? "" : `, in "${clip(finding.test, MAX_TITLE)}"`;
  return printable(
    `${clipPath(finding.file, MAX_FILE)}: ${clip(finding.kind, MAX_KIND)}${where}${test}: ${clip(finding.message, MAX_MESSAGE)}`,
  );
}

export function findingBrief(finding: GuardFinding): string {
  const test =
    finding.test === null ? "" : ` ("${clip(finding.test, BRIEF_TITLE)}")`;
  return printable(
    `jevy guard: ${clip(finding.kind, MAX_KIND)} in ${clipPath(finding.file, BRIEF_FILE)}${test}`,
  );
}

/**
 * As many of `lines` as fit in `room` characters, indented, then a count of
 * the rest. When even the first few do not fit they are cut shorter, never
 * dropped: a reason that names no finding tells the agent nothing.
 */
export function listBody(
  lines: readonly string[],
  limit: number,
): (room: number) => string {
  return (room) => {
    const candidates = lines.slice(0, limit);
    const least = Math.min(MIN_FINDINGS, candidates.length);
    // Two for the indent, one for the line break, and the "and N more" line.
    const space = room - 30;
    const shown: string[] = [];
    let used = 0;
    for (const line of candidates) {
      if (used + line.length + 3 > space) {
        break;
      }
      shown.push(line);
      used += line.length + 3;
    }
    const kept =
      shown.length >= least
        ? shown
        : candidates
            .slice(0, least)
            .map((line) =>
              clip(line, Math.max(1, Math.floor(space / least) - 3)),
            );
    const more = lines.length - kept.length;
    return indent(
      (more > 0 ? [...kept, `and ${String(more)} more`] : kept).join("\n"),
    );
  };
}

/** Bulk failures after the others, each group in its own order. */
function byPriority(failures: readonly Failure[]): Failure[] {
  return [
    ...failures.filter((failure) => failure.bulk !== true),
    ...failures.filter((failure) => failure.bulk === true),
  ];
}

/**
 * The failures written out for the agent in at most `room` characters.
 *
 * Headlines first, and they may take half the room: every failure that fits
 * is named, the few that are not checks before the checks, and the rest are
 * counted. What is left goes to the bodies. Lists and other non-check
 * bodies take what they need from it, up to an equal share; the output of
 * the failed checks shares the remainder. So one check that prints a great
 * deal, or two hundred that fail, cannot push the guard's findings out.
 */
function sections(failures: readonly Failure[], room: number): string[] {
  const ordered = byPriority(failures);
  const shown = new Set<Failure>();
  const headlines = new Map<Failure, string>();
  let used = 0;
  for (const failure of ordered) {
    const headline = clip(failure.headline, MAX_HEADLINE);
    if (used + headline.length + 2 > room / 2 && shown.size > 0) {
      break;
    }
    shown.add(failure);
    headlines.set(failure, headline);
    used += headline.length + 2;
  }
  const left = failures.length - shown.size;
  let free = room - used - (left > 0 ? 40 : 0);
  const bodies = new Map<Failure, string>();
  const withBody = ordered.filter(
    (failure) => shown.has(failure) && failure.body !== null,
  );
  const bulk = withBody.filter((failure) => failure.bulk === true);
  const others = withBody.filter((failure) => failure.bulk !== true);
  // `others` come first in `ordered`, so `free` is still whole for them.
  let forOthers = bulk.length === 0 ? free : Math.floor(free * LIST_SHARE);
  for (const [index, failure] of withBody.entries()) {
    const isBulk = failure.bulk === true;
    const waiting = isBulk ? withBody.length - index : others.length - index;
    const share = Math.max(
      0,
      Math.floor((isBulk ? free : forOthers) / waiting),
    );
    const text = (failure.body?.(share) ?? "").slice(0, share);
    bodies.set(failure, text);
    free -= text.length + 1;
    forOthers -= text.length + 1;
  }
  const out = failures
    .filter((failure) => shown.has(failure))
    .map((failure) => {
      const body = bodies.get(failure) ?? "";
      const headline = headlines.get(failure) ?? "";
      return body === "" ? headline : `${headline}\n${body}`;
    });
  return left > 0 ? [...out, `and ${String(left)} more failures`] : out;
}

export function block(failures: readonly Failure[]): CliResult {
  const intro = "jevy hook stop: the work is not done.";
  // Two line breaks between the parts, one at the end.
  const room = MAX_REASON - intro.length - CLOSING.length - 5;
  const parts = [intro, ...sections(failures, room), CLOSING];
  return { code: 2, stdout: "", stderr: `${parts.join("\n\n")}\n` };
}

/** As many of `lines` as fit in `room` characters, then a count of the rest. */
function fitted(lines: readonly string[], room: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const [index, line] of lines.entries()) {
    used += line.length + 1;
    if (used > room) {
      return [...out, `- and ${String(lines.length - index)} more`];
    }
    out.push(line);
  }
  return out;
}

/** Why the agent is let go although something still fails. */
type Release =
  /** The same failure again. */
  | "same"
  /** The chain is too long. */
  | "cap"
  /** The hook cannot keep its count, so it cannot tell either of the above. */
  | "state";

function releaseText(why: Release): string {
  switch (why) {
    case "same":
      return `The stop hook blocked it ${String(SAME_FAILURE_LIMIT)} times in a row for the same failure and the failure is still there.`;
    case "cap":
      return `The stop hook blocked it ${String(CHAIN_LIMIT)} times in this turn and the checks never passed.`;
    case "state":
      return "The stop hook could not keep its state (the files it counts its blocks in cannot be read or written), so it did not block the agent again: without a count it would block for ever.";
  }
}

/**
 * Let the agent stop and tell the person why that is not good news.
 *
 * Exit 0 with a `systemMessage` in the JSON on stdout is the documented way
 * for a Claude Code hook to show the user a warning. The agent does not see
 * it, which is the point: it has had its chances, and the next move is a
 * person's.
 *
 * Every line is cut to a width, so each failure is named whatever the
 * length of a test title or a command, and the lines that do not fit are
 * counted.
 */
export function allow(failures: readonly Failure[], why: Release): CliResult {
  const head = [
    `Jevy let the agent stop, but the checks still fail. ${releaseText(why)}`,
    "What failed:",
  ];
  const brief = byPriority(failures).flatMap((failure) =>
    failure.brief.map((line) => `- ${clip(line, MAX_BRIEF)}`),
  );
  const room = MAX_SYSTEM_MESSAGE - head.join("\n").length - 40;
  const systemMessage = [...head, ...fitted(brief, room)].join("\n");
  return {
    code: 0,
    stdout: `${JSON.stringify({ systemMessage })}\n`,
    stderr: "",
  };
}
