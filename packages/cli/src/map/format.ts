import { printable } from "../guard/report.js";
import type { AppMap } from "./app-router.js";

/**
 * The app map as a person reads it (DESIGN.md §8.2). Every name comes from
 * the repository, so each is printed with its control characters escaped.
 * Nothing here depends on the machine or the time: two runs over the same
 * files print the same bytes.
 */

/** What `jevy map` prints: each page, then each API endpoint, then what was left out. */
export function formatMap(map: AppMap): string {
  const lines = [`jevy map: ${headline(map)}`];
  if (map.pages.length > 0) {
    lines.push("", "Pages", ...map.pages.map((page) => `  ${routeLine(page)}`));
  }
  if (map.endpoints.length > 0) {
    lines.push(
      "",
      "API endpoints",
      ...map.endpoints.map((endpoint) => `  ${routeLine(endpoint)}`),
    );
  }
  lines.push(...leftOutLines(map));
  return `${lines.join("\n")}\n`;
}

/** A page or an endpoint on one line: its route, then its file. */
export function routeLine(entry: {
  readonly route: string;
  readonly file: string;
}): string {
  return `${printable(entry.route)}  (${printable(entry.file)})`;
}

/**
 * What the map holds no route for, each part after a blank line: the files
 * it could not map, with the reason, and the linked directories it did not
 * walk into. A file left out without a word would read as "the app has no
 * such page".
 */
export function leftOutLines(
  map: Pick<AppMap, "unmapped" | "links">,
): readonly string[] {
  const lines: string[] = [];
  if (map.unmapped.length > 0) {
    lines.push(
      "",
      `Not mapped: ${counted(map.unmapped.length, "file")}`,
      ...map.unmapped.map(
        (one) => `  ${printable(one.file)}  (${printable(one.why)})`,
      ),
    );
  }
  if (map.links.length > 0) {
    lines.push(
      "",
      `Not followed: ${counted(map.links.length, "symbolic link")} to a directory, whose pages and API endpoints are not listed`,
      ...map.links.map((link) => `  ${printable(link)}`),
    );
  }
  return lines;
}

function headline(map: AppMap): string {
  const pages = map.pages.length;
  const endpoints = map.endpoints.length;
  if (pages === 0 && endpoints === 0) {
    return "no page and no API endpoint found";
  }
  return `${counted(pages, "page")} and ${counted(endpoints, "API endpoint")}`;
}

/** `1 page`, `2 pages`. */
export function counted(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}
