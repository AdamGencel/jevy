---
"@jevyjs/cli": patch
---

Map every page and API endpoint of a Next.js App Router app (roadmap step 5), with a new `jevy map` command, and put a visited address under the dynamic route that serves it.

- **`jevy map`.** Lists every page (`page.js`, `.jsx`, `.ts`, `.tsx`) and API endpoint (`route.*` with the same endings), each with its route and its file, from file paths alone: no file of the app is opened or run, and no test run is needed. The output is sorted, so two runs print the same bytes, and nothing is written. It exits `0` when it prints the map, and `2` on a usage error or when the app directory is missing or holds a folder it cannot read.
- **Dynamic routes.** `[id]` is a dynamic segment, `[...slug]` a catch-all segment and `[[...slug]]` an optional one. A route group such as `(shop)` is left out of the route.
- **`jevy coverage` matches a visit to its route.** `/orders/42` counts for `/orders/[id]`. When several routes fit, the one Next.js would serve is chosen: static before dynamic, dynamic before catch-all, catch-all before optional catch-all. An address that an API endpoint answers, or a page in a parallel route, is not counted for a dynamic page beside it. A path that was redacted whole (`/[REDACTED]`) counts for no route.
- **API endpoints are listed in `jevy coverage` without tests.** Which tests call an endpoint is not recorded yet.
- **A file the map cannot give a route is named with the reason,** under "Not mapped", in both commands: a file under a parallel route (`@modal`) or an intercepting route (`(..)photo`), a folder name in a bracket or parenthesis form the map does not know, a catch-all segment that is not last, `page.md` and `page.mdx`, and a second file that serves what another file already serves. This replaces the "Not mapped yet" list of `jevy coverage`.
- **Changed exports of `@jevyjs/cli`:** `mapPages` is now `mapApp`, and `AppMap` gains `endpoints`; `unmapped` holds a reason with each file.
- **Not built yet:** which tests call an endpoint, routers other than the App Router, critical areas, and JSON output.
