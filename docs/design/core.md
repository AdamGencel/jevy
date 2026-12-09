# Design: the decision layer (`@jevyjs/core`)

Sections 5.1 to 5.6 of the Jevy design. Section 5.7, the generic LLM decider, is in [deciders-llm.md](deciders-llm.md). It describes code that is in the tree and tested. Section numbers are shared by all the design files, so "§5.3" names the same section wherever it is written; [DESIGN.md](../DESIGN.md) is the overview and says which file holds each section.

## 5.1 The decider contract

A decider answers named, typed questions about one state. The three question kinds cover every decision point, and any LLM can emulate them with structured output.

```ts
type Question =
  | { kind: "yesno"; prompt: string; criteria?: string }
  | { kind: "choice"; prompt: string; options: { id: string; label: string }[] } // 1 to 255 options
  | { kind: "score"; prompt: string; levels: string[] }; // 2 to 10 levels, worst to best

interface Answer {
  value: string;
  confidence: number;
  abstained?: boolean;
  raw?: unknown;
}

interface DecisionState {
  snapshot: AccessibilityNode;
  url?: string;
  goal?: string;
  wallet?: WalletContext;
}

interface Decider {
  readonly id: string; // "llm:<provider>/<model>", "kev", "jev"
  readonly model: string; // a pinned model id
  decide(
    state: DecisionState,
    questions: Record<string, Question>,
  ): Promise<Record<string, Answer>>;
}
```

- **`callDecider` is the only supported way to call a decider.** It redacts and prunes the state, redacts the questions, calls `decide`, and checks the answers. It returns `{ answers, truncated }`.
- **There is no screenshot field.** `prepareDecisionState` throws if a `screenshot` property is present.
- **Limits are part of the contract.** More than 255 options, or a score outside 2 to 10 levels, throws. Core does not drop options to fit. The 255 cap is Jev's choice limit; every adapter must accept the same questions.
- **`confidence` is one number today,** and it is not trusted until `eval` has calibrated it (§8.8).

**The question is redacted too.** `callDecider` redacts each prompt, yes/no criteria and choice label with the same rules as the snapshot before the decider sees them: a prompt is written by a person or an agent and can quote an email or a key as easily as a page can. Option ids and score levels are the values a decider answers with, so they are sent as written. One that redaction would change is refused with `RedactionError` before any call. Answers are checked against the questions as the caller wrote them.

**Abstention.** An `Answer` may set `abstained: true` when the decider cannot decide from the state it was given. The answer must still have a non-empty string `value` (free text such as a reason) and a `confidence` in [0, 1]. The value is not checked against the yes/no values, option ids or levels. An abstained answer always gates to `needs-review`, whatever its confidence, and `probabilityOfYes` refuses it with a `QuestionError`. An `abstained` field that is present but not a boolean is a `QuestionError`. A decider should abstain rather than guess, because a guessed "no" would be an unearned `fail`.

**Answer keys are own properties.** `assertAnswers` checks own properties only (`Object.hasOwn`), in both directions. Without this, an extra answer named `constructor`, `toString` or `__proto__` would be accepted, and a missing answer for a question with such a name would be found on `Object.prototype`.

## 5.2 Verdicts and the gate

```ts
type Verdict = "pass" | "fail" | "needs-review";
interface Thresholds {
  pass: number;
  fail: number;
} // defaults 0.8 and 0.5, placeholders until eval
```

`gateAnswer(question, answer, thresholds, { truncated })` maps one answer to a verdict.

Yes/no confidence is how sure the decider is of the value it returned. The gate does not convert that into P(the statement holds), and it does not flip a weak answer into the opposite verdict.

- A `yes` is `pass` only when confidence >= `pass`. With the defaults, `yes` at 0.8 or 0.93 passes. `yes` at 0.79 or 0.25 is `needs-review`.
- A `no` is `fail` only when confidence >= `pass`. That is a confident no. With the defaults, `no` at 0.8 or 0.93 fails. `no` at 0.79 or 0.125 is `needs-review`.
- Anything below `pass` is `needs-review`, whether the value is `yes` or `no`, and whether confidence sits between `fail` and `pass` or below `fail`.

The `fail` threshold does not change a yes/no verdict. Using it as a cut on P(yes) was the rule that flipped a `no` at 0.125 into `pass` (because `1 - 0.125 = 0.875`) and that failed a weak `yes`. Both are rejected: uncertainty is `needs-review`, not evidence for the other answer, and not a product failure. Projects may still set `fail`. Two different `fail` values with the same `pass` produce the same yes/no verdict. `fail` must remain strictly below `pass` because score verdicts use the band between them.

Score levels are ordered from worst to best. The chosen level is a position from 0 to 1, then moved toward 0.5 by `(1 - confidence)`. The adjusted position is `pass` when it is >= `pass`, `fail` when it is < `fail`, and `needs-review` in between. That is a point on an ordered scale. It is not the yes/no rule, and it does not invert a boolean answer.

A choice must name one of the option ids. Confidence at or above `pass` accepts it (`pass`); anything lower is `needs-review`. A choice is never `fail`. The `fail` threshold does not apply. More than 255 options, or a score outside 2 to 10 levels, throws. Core does not drop options to fit the cap.

**Truncation reaches the verdict.** `callDecider` returns a `DecisionResult` of `{ answers, truncated }`. `truncated` is what pruning reported for the snapshot the decider actually saw. Pass it on as `gateAnswer(question, answer, thresholds, { truncated })`. When `truncated` is `true`, a verdict that would be `fail` becomes `needs-review`, for yes/no and for score. `pass` and `needs-review` do not change, and a choice is never `fail` in any case. The reason for the asymmetry: a "no" about a pruned page may only mean the evidence was pruned away, while a "yes" means the evidence was seen. A `truncated` value that is not a boolean throws `QuestionError`.

## 5.3 Snapshots: validation, hash and pruning

The state a decider sees, and the state a verdict is bound to, is an `AccessibilityNode` tree: `role`, `name`, `value`, states and `children`. It is core's own format. Core does not depend on Playwright; §6.1 says how a Playwright page becomes one.

**Validation.** Before any text is read, `redactSnapshot` and `normaliseSnapshot` (and so `hashSnapshot`, `prepareDecisionState` and `callDecider`) run `validateSnapshot`. A node that is null, an array or a primitive throws `SnapshotError`, and so does: a role that is not a non-empty string; `children` that is not an array; a `value` that is not a string or a finite number; or a name, description, valuetext, roledescription, keyshortcuts, invalid, autocomplete, haspopup, orientation or url that is not a string. The message names the problem and the node's path, such as `children[2].children[0]`. A node object used in two places is two nodes and hashes like a copy. Only a node that is its own ancestor is a cycle. A tree deeper than `MAX_SNAPSHOT_DEPTH` (512 levels below the root) is rejected, so a runaway tree fails with a clear error instead of overflowing the stack. A tree with more than `MAX_SNAPSHOT_NODES` (250,000) nodes, counting a reused node once for each place it appears, is rejected too: a few dozen objects that each hold the next one twice would otherwise expand without end.

**What the hash covers.** `hashSnapshot` returns `sha256:` and 64 hex characters. The payload is canonical JSON `{ v, rules, tree }` of the redacted, normalised tree, or of one region of it. Pruning does not affect the hash: a node removed only to fit a token budget still changes the hash when the page changes. The page's own URL is not part of the snapshot hash; a link's `url` is (below).

The same hash:

- Key order, collapsed whitespace, and `children: []` versus no children.
- `focused`, and fields outside the allow-list (`autocomplete`, `orientation`, `multiline`, `haspopup`, `keyshortcuts`, and the other presentational flags).
- Inner `none` and `presentation` nodes, and unnamed `generic` nodes. Their children are promoted. The root node is kept.
- Timestamps that include a time (`2026-10-28T01:02:03Z`), relative times (`3 seconds ago`), UUIDs, and runs of 8 or more digits.
- A link's query string, fragment and credentials, its matrix parameters and the value of a `name=value` path segment, the case of its scheme and host, and everything after a scheme other than `http`, `https`, `ws`, `wss`, `ftp` and `file` (`javascript:`, `data:`, `mailto:`).

A new hash:

- Accessible name, role, added or removed nodes.
- `checked`, `pressed`, `expanded`, `selected`, `disabled`, `required`, `readonly`, `modal`, heading `level`, and a numeric `value`.
- A bare calendar date (`Due 2026-10-28`). Dates without a time are treated as content.
- A short number (`Order 42`). Long digit runs are the volatile ones.
- A link's scheme, host or path: a "Pay" link that points somewhere new.
- A link's trailing slash, an explicit default port (`:443`) and the case of a percent-escape (`%7E` against `%7e`). They are kept as written, since telling them apart would need a URL parser's rules.

**A link's URL.** `url` is an optional string on a node. Redaction and normalisation both reduce it to scheme, host and path with `reduceUrl`, so only that part is hashed, rendered or sent. The URL is read the way a browser reads it, so that what is dropped is what a browser would treat as credentials, query or fragment:

- Leading spaces and control characters are ignored, and so are tabs and newlines in the scheme and the authority. The scheme is read ignoring case, whitespace and control characters, so `Java\tScript:` counts.
- Only `http`, `https`, `ws`, `wss`, `ftp` and `file` keep a host and a path. Any other scheme is reduced to the scheme alone, with or without `//` after it: `javascript:alert(1)` and `javascript://x%0Aalert(1)` both become `javascript:`, and the same holds for `data:`, `mailto:`, `tel:`, `blob:` and the rest. What follows such a scheme is content (a script, a document, an address, a phone number), not a location.
- For those six schemes, and for a relative URL (whose page is assumed to use one of them), `\` counts as `/`. Any run of slashes after the scheme, including none, starts the authority, which ends at the next `/`, `\`, `?` or `#`. So `https:\\good.example\pay`, `https:good.example/pay` and `https:////good.example/pay` all become `https://good.example/pay`, and `\\host/x` and `///host/x` become `//host/x`. A `file:` URL with two or more slashes has a host (`file:///srv` has an empty one); with fewer, a path.
- Credentials in the authority are dropped: everything up to its last `@`. The scheme and the host are lowercased; the path keeps its case.
- The query string and the fragment are dropped. That is where session tokens, signed links and reset codes live, and where a cache buster or tracking id would give the same page a new hash on every run. A hash-routed app's route sits in the fragment, so it is lost too. For the same reason each path segment loses a matrix parameter (`;` up to the next `/`, as in `/app;jsessionid=…`) and the value of a `name=value` segment (`/api/key=abc` becomes `/api/key=`).
- A relative URL stays relative. `?page=2` and `#main` reduce to nothing, and the field is omitted.
- A URL a browser could not read safely is reduced to its scheme: an empty host, a port that is not a number (`https://user:pa/ss@host` would read `pa` as the port), or an `@` after a `?` or `#` in the authority (`https://user:pa?ss@host`), where the text could be a password or a query and keeping any of it could keep a secret. Any other malformed URL is not rejected: it is cut as above and kept as text.
- Nothing decodes, resolves or validates the URL further, so the reduction is idempotent and does not depend on a parser's version. Tests compare its host and path with Node's WHATWG `URL` parser.

What is left goes through the text rules: redaction (§5.4), then normalisation's volatile patterns, so `/orders/123456789` becomes `/orders/[num]`. The URL is reduced again after each, so a replacement or placeholder cannot bring back a query string or a script scheme. An unnamed `generic` node with a URL is not unwrapped.

A region is `{ role, name? }`, matched on the normalised tree, first hit in tree order. The caller's name is normalised the same way. A miss throws, instead of hashing the whole page.

`normalise.disable` can turn off `uuid`, `timestamp`, `relative-time`, or `long-digits`. Extra `replace` patterns and `dropRoles` are added. `none` and `presentation` always drop.

**The hash carries a rules version.** The hashed digest is the canonical JSON `{ v: SNAPSHOT_HASH_VERSION, rules: SNAPSHOT_RULES_VERSION, tree }`, with `SNAPSHOT_HASH_VERSION = 2` and `SNAPSHOT_RULES_VERSION = 3`. Rules version 1 was the built-in rule set before the November 2026 seed-phrase and key-pattern changes. Version 2 was the rule set before a link's `url` joined the hashed tree (step 3); every hash changed with that bump, and a tree without a link changed only through the version number. A change to a built-in redaction or normalisation rule can change the hashed tree without any change to the hashing code, so the built-in rules carry their own version. `golden-hash.test.ts` pins nine snapshots to literal hashes: a plain page, an email address, a password textbox, a seed phrase split one word per node, a 0x private key, volatile text, an unwrapped generic node, a region slice, and links with a query string, a fragment and credentials.

**Rules fingerprint.** `rulesFingerprint({ redact, normalise })` returns `sha256:` plus 64 hex characters over canonical JSON of four things: the hash version, the rules version, the project's redact rules in order, and the resolved normalise options. In that JSON:

- a RegExp is written as `{ source, flags }`, with `g`, `y` and `d` dropped because matching ignores them, and the other flags sorted;
- a role rule is written as its role, its name (a string or a serialised RegExp) and its replacement;
- `disable` and `dropRoles` are sorted, and `replace` keeps its order.

`region` is not included. Equal rules give an equal fingerprint, and any rule change that could change a snapshot hash gives a different one. The decision cache stores the fingerprint so that a miss can say "your redaction or normalisation rules changed" instead of "the page changed".

**Pruning.** The token estimate is `ceil(canonicalJson.length / 4)`. It is not a model tokenizer. Default prune limits are 400 nodes, depth 16, and 12,000 tokens. Kev uses 6,000 tokens so a question still fits in the 8,192-token window. `maxNodes` must be an integer of at least 1, `maxDepth` an integer of at least 0, and `maxTokens` a finite number above 0; anything else throws `SnapshotError`. Depth is cut first, for every node. Then nodes are removed in a fixed order. A node is protected when its role is in `keepRoles`, when it sits inside such a node, or when it contains one. The default `keepRoles` is `DEFAULT_KEEP_ROLES`: alert, alertdialog, dialog, status and heading, because an error banner, a dialog or a heading is what a question is most often about. Every unprotected node goes before any protected one. Within each group the deepest node goes first, and ties go to the one latest in document order, so earlier content survives. `keepRoles` replaces the default, and `keepRoles: []` gives the plain deepest-first order. The root stays. An unprotected node never has a protected descendant, so a node always comes after its descendants. That means the removal order is fixed up front and the number of removals is found by binary search, so pruning is O(n log n). If the bare root is still over budget, its url, name, description, valuetext, string value and roledescription are shortened in that order. The URL goes first because where a link points matters less to a question than what it says. Each is dropped entirely before the next is touched, and a surrogate pair is never split. If even the bare root does not fit, `SnapshotError` is thrown. A tree that was cut is checked for secrets again, and `RedactionError` is thrown if one is found: removing a node can bring the two halves of a seed phrase together, and a prefix of clean text can match a pattern (100 hex characters are not a key; their first 64 are). A pruned result is never over its node or token budget. `truncated` is reported and is not hashed. `callDecider` sets the budget from `decider.id`, so a Kev decider always gets the Kev budget.

**Rendering for a prompt.** `renderSnapshot(tree)` returns the compact form a model reads, in the indented style of Playwright's aria snapshot, one node per line:

```
- form "Sign in":
  - textbox "PIN" [required]: "[REDACTED]"
  - button "Pay" [disabled]
  - link "Terms":
    - /url: "/terms"
```

It renders only the fields core hashes, in a fixed order, so two trees that hash the same render the same. States follow the canonical order; a true state prints bare (`[disabled]`) and any other value after `=` (`[checked=false]`, `[checked=mixed]`, `[level=2]`). The value follows a colon. `url`, `description`, `valuetext` and `roledescription` are child lines starting with `/`, before the children. Every string is quoted and escaped, so a name holding a newline, a quote or a leading `- ` cannot fake a line or a nested node. Line and paragraph separators, C1 controls, every format character (`Cf`: direction marks, zero-width characters, tag characters) and every default-ignorable code point (variation selectors, Hangul fillers) are escaped as well, as `\uXXXX` or `\u{XXXXX}`, since JSON leaves them alone and a reader would not see them. Core exports this quoting as `quoteForPrompt(text)`, so a decider's own prompt lines are escaped the same way. String values are quoted, so `"2"` and `2` stay distinct, as in the hash. It is a pure function of the tree it is given: it validates but does not redact, normalise or prune, so the caller passes the prepared tree (`callDecider` hands a decider one). It lives in core so every model adapter renders the same way.

## 5.4 Redaction

Redaction runs inside `hashSnapshot`, `prepareDecisionState`, and `callDecider`. Built-in rules always run. `redact` in config adds rules. If a second pass still matches a secret pattern, `RedactionError` is thrown and nothing is returned.

Built-ins remove PEM private keys, AWS access keys, GitHub tokens, Slack tokens, Stripe-style keys, `sk-` keys, Google `AIza` API keys, JWTs, bearer tokens, `api_key=` / `password=` assignments, email addresses, and common phone numbers. A seed phrase is a run of 12 or more words from the BIP-39 English wordlist, which is vendored for that check only. The words may be separated by whitespace, list numbers (`1.`, `2)`) or punctuation such as commas, and the whole run is redacted, including any BIP-39 word next to it (a heading ending in "Phrase" loses that word). The checksum is not checked, so a run of ordinary BIP-39 words is redacted too; that is the safe direction to be wrong in. A phrase shown one word per node, as wallet grids do, is found by reading the text fields of the tree node by node in document order, in three readings, each checked on its own: name, description, value and valuetext; the fields in the order `renderSnapshot` prints them (name, value, url, description, valuetext, roledescription), which is what a model reads; and link URLs alone, so the paths of neighbouring links are read together. Each word is replaced in its own field and list numbers are kept. After normalisation, and again after pruning has cut anything, the tree is checked again, and a phrase that survives throws `RedactionError`.

64 hex characters, with or without a `0x` prefix, are treated as a private key and redacted (wallets often export keys without `0x`). A 40-hex address is not: addresses are public and are often the thing under test. A transaction hash, or any SHA-256 hex digest, has the same shape as a private key, so it is redacted too. That is the tradeoff to confirm.

A textbox or searchbox whose name, description or autocomplete says password, passcode, passphrase, secret, API key, mnemonic, seed phrase, recovery phrase, or private key (with or without a space, hyphen or underscore, so `privateKey` counts) has its value replaced. The accessible name stays, so the hash still shows that the control exists. The replacement token is `[REDACTED]`, so two secrets in the same place hash the same. Wallet field names are split into words (`privateKey` becomes private, key). A field is replaced entirely when one word is secret, seed, mnemonic, password, passphrase, passcode, privkey or apikey, or two adjacent words are private key, API key, access/auth/refresh/session/bearer token, or recovery phrase. Plain `token`, `key` and `publicKey` are kept: on an approve prompt the token address is the thing under test. Every value still passes through the text patterns, so a raw key in a field such as `pk` is caught there. Core exports the name rule as `isSecretFieldName(text)` so the snapshot bridge (§6.1) recognises the same fields.

A link's `url` is reduced to scheme, host and path before the text patterns run (`redactUrl`; the rules are in §5.3), so credentials, a token in the query string, a matrix parameter or a script in a `javascript:` URL is dropped whether or not a pattern would recognise it. Any other secret in the path is caught only by a text pattern or a project rule: `/reset/ada@example.com` becomes `/reset/[REDACTED]`, but an opaque reset token in the path is kept. After normalisation the URL is checked again, and one that redaction would still change throws `RedactionError`. The page's own `url` in a decision state follows the same rule: a token in its path (`/reset-password/<code>`, an invite id) reaches the decider unless a project rule matches it.

Some text is passed to a decider as it is, because it is a key or a value the answer is checked against: a question's name, a choice option id, a score level, and a wallet field's name. `callDecider` (and `prepareDecisionState`, for wallet field names) refuses any of them that redaction would change with `RedactionError`, before the decider is called. The message never quotes the text.

## 5.5 Decision cache

A test asks a decider a question about a page. The answer is stored in git. Later runs, CI above all, replay the stored answer with no model call. A stored answer is reused only for the same question in the same spec, about the same state, from the same decider and the same model.

**Location and store.** By default `.jevy/decisions/`, committed to git. One JSON Lines file per spec at `<dir>/<spec>.jsonl` (for example `.jevy/decisions/tests/checkout.spec.ts.jsonl`). A spec path must be relative and use forward slashes, with no empty, `.` or `..` segment and no NUL; anything else is a `CacheError`. The store interface is `DecisionStore { latest(key), forStep(spec, step), append(records), list(spec?) }`. Core ships `JsonlDecisionStore({ dir })` and `MemoryDecisionStore` (for tests). The JSONL store reads every `.jsonl` file under `dir` once, on first use, and keeps an in-memory index. That suits one test run with a single writer per directory; open a new store to see files another process wrote. A malformed line is a `CacheError` naming `<file>:<line>`. A record of an older version (`v: 1`) is skipped, not rejected: no key computed today can find it, so its step misses with `no-entry` and is asked again. The line stays in the file, which is append-only. Its field names are still checked against version 1's list, and an unknown one (`page`, say) is a `CacheError` as on a current line, so an old-looking line cannot carry page text into a committed cache.

Two specs whose file names differ only by case (`tests/A.spec.ts` and `tests/a.spec.ts`) would share one file on macOS and Windows, and the cache would then fail to load. The store refuses to record a spec whose file name differs only by case or Unicode normalisation from another spec's in the store or the same batch, on every file system so that a cache stays portable, and names both specs. A file that already holds both spellings fails to load with an error that names both specs and the cause.

**Key.** `decisionKey` is `sha256:` plus hex over canonical JSON with the key order `{ v: 2, spec, kind, question, options, snapshotHash, decider, model }`.

- `spec` is the spec exactly as written, which is also what the record holds. A spec that redaction or normalisation would change (an email address or a project rule's match in the path, a doubled space, an NFKC compatibility character such as `ﬁ`) is refused with a `CacheError` before the store, the memo or a decider is touched. Redacting it instead would let two specs share every key and one file, so a person's review of one would replay for the other. The message names the rule, never the matched text, and says to rename the spec file. The key is scoped to its spec so that one spec's record, and a person's review of it, never answers the same question in another spec, and deleting one spec's file never removes another's answer. The cost: the same question in two specs is asked twice, and a renamed spec misses with `no-entry` and is recorded again. The step is not in the key: it is an ordinal and moves when an assertion is inserted.
- `question` is `questionText(question, redact)`: the prompt redacted and whitespace-collapsed, plus `\nCriteria: <criteria>` for a yes/no question with criteria.
- `options` are the `{ id, label }` pairs sorted by id for a choice (a changed label changes the key), the levels in order for a score, and `[]` for yes/no.
- `snapshotHash` is `hashSnapshot` of the redacted, normalised tree, or of the step's region. When a region is given, the decider is also shown only that region.
- `DECISION_KEY_VERSION` is 2. Version 1 did not cover the spec. `DECISION_RECORD_VERSION` moves with it, so a record's `v` says which key version computed its `key`.

**Record (one line, keys always in this order):**

```json
{
  "v": 2,
  "key": "sha256:…",
  "spec": "tests/checkout.spec.ts",
  "step": "checkout › pays by card#2",
  "kind": "yesno",
  "question": "The page shows the order as confirmed",
  "snapshotHash": "sha256:…",
  "decider": "jev",
  "model": "jev-1.14.0",
  "answer": "yes",
  "confidence": 0.93,
  "abstained": false,
  "truncated": false,
  "verdict": "pass",
  "thresholds": { "pass": 0.8, "fail": 0.5 },
  "rules": "sha256:…",
  "createdAt": "2026-10-27T22:00:00.000Z",
  "reviewedBy": null,
  "reviewVerdict": null
}
```

- `truncated`: the decider saw a cut-off snapshot.
- `abstained`: the decider declined to answer.
- `rules`: `rulesFingerprint` of the redact and normalise rules at write time.
- `verdict` and `thresholds`: what applied at write time.
- `createdAt`: ISO 8601 UTC.
- `reviewedBy` and `reviewVerdict` (`"pass"` or `"fail"`) are both null or both set.

`parseRecord` rejects any unknown field, a wrong `v`, or any malformed value with `CacheError`. A record never contains a snapshot or page text other than the question. Step, question and answer go through `redactText` before anything is written, the spec must already be unchanged by it, and a redaction failure writes nothing. An answer that redaction would change (other than an abstention's free text) is refused, because it could never be replayed.

**Modes and hits.** `createDecisionSession({ store, mode, deciderId, model, decider?, thresholds, snapshot?, now?, memo? })` and `session.decide({ spec, step, question, state, region? })` return `{ verdict, source, key, snapshotHash, truncated, answer?, reason?, record? }`.

- A hit's record must name the spec, question, snapshot, decider and model its key stands for. Any mismatch is a `CacheError`: the file was edited or corrupted.
- A hit with a human review returns `reviewVerdict` with source `review`, and is not gated.
- Any other hit is re-gated with the current thresholds and the record's `truncated` flag (source `cache`). If the result differs from the stored verdict, the reason is `regated-below-threshold`.
- `replay` never calls the decider; a miss is `needs-review` with source `none`.
- `replay-or-query` calls the decider on a miss.
- `record` always calls it.

**Miss reasons.** Look at the step's records with the same question text. If there are none, the reason is `no-entry`. Otherwise compare with the most recent one: different `rules` gives `redaction-changed`; a different decider or model gives `model-changed`; anything else gives `snapshot-changed`.

**Writes held until the test confirms.** Records from decider calls are held by the session. `confirm()` appends them (call it when the test passes), and `discard()` drops them (call it when it fails). A held record is not a hit. The Playwright matcher saves an answer only when its test passes, with one exception: when `toSatisfy.blocking` is on and the test failed only on its own blocking `fail`, that "no" is kept, so a replay in CI fails the same way until a person reviews it (§6.2).

**Run memo.** A `RunMemo` maps a key to the answer and truncation drawn in this run. `createRunMemo()` keeps it in memory for one process; a memo may also be shared between processes. Pass one memo to all sessions of a run. When the memo has the key, `decide` does not call the decider again, in any mode, so a Playwright retry cannot draw a new answer. The Playwright matcher shares one memo between the worker processes of a run through files, one directory per run (§6.2).

- **A retry holds a record.** A session that takes an answer from the memo and holds no record for that key builds one from the remembered answer, gated with its own thresholds, and holds it. A retry that passes therefore writes the record, and the next run replays it.
- **One record per key.** A session never holds two records for one key. Calls on one key run one after another, and before the memo or the decider the session reuses a record it already holds or has written for the key, so concurrent calls, or a memo that does not keep what was set, cost one decider call. The record is per key, not per step: a later step that asks the same key gets the same record, whose `step` names the first step that asked. When the store's last record for the key already carries the same decision (all fields but `createdAt` and `step`), that record is returned and nothing is held, so record mode, or a later test sharing the memo, writes no duplicate line.
- **A memo entry is checked.** `undefined` or `null` from `get` is a miss. Any other value must be `{ answer, truncated }` with an answer valid for the question, or it is a `CacheError`.
- **The first answer wins.** After `memo.set(key, entry)` the session reads `memo.get(key)` and uses what it gets. A memo keeps the first entry set for a key, so two workers that miss at once both use and record the first answer. An entry read from the memo is redacted again before use, because a shared memo returns what another process wrote.
- **A failed decider leaves nothing.** When the decider rejects, with `DeciderError` (it could not be reached, or kept returning invalid output) or any other error, `decide` rejects with that error and nothing is memoised or held, so the next attempt asks again. Only `DeciderError` is meant to become `needs-review`; the matcher does that, not the session.

**Review semantics.** A human decision is recorded by appending a copy of the record with `reviewedBy` and `reviewVerdict` set. The last appended record for a key wins. Who may set `reviewedBy` is not restricted yet. `jevy guard` flags every approval added in a diff (§7), and roadmap step 10 makes approvals checkable (§8.7).

**Other storage.** `cache.store` in config is rejected. A project that wants its records somewhere else implements `DecisionStore`.

### Why a cached verdict is not the recording checking itself

e2e caches verified action paths and runs assertions live. The objection to caching an assertion verdict is that replay would be "verifying the recording with the recording": the stored answer would pass the test because it is the stored answer. Midscene also leaves `aiAssert`, `aiQuery` and `aiBoolean` uncached. Jevy does cache verdicts. The rules below are what keep a replay from being the recording checking itself.

- **Bound to a redacted state hash and to the decider and model.** The key covers the spec, the question kind and text, the options, the snapshot hash, the decider id and the model. The snapshot hash is of the redacted, normalised tree (or one region of it), not of the verdict. The record does not store the raw page.
- **Invalidated by a relevant state change.** A change to an accessible name, role, value or the nodes the hash covers is a different key. The old verdict is not a hit. Normalisation still drops cosmetic changes (timestamps, UUIDs, long digit runs) so those do not force a new call. See §5.3.
- **Re-gated on replay.** A hit passes the stored answer through the confidence gate again, using the project's current thresholds. Replay can return `needs-review` when the recorded answer was `pass` or `fail`. An abstention stays `needs-review`.
- **Refreshable.** `replay` never calls a model: a miss is `needs-review`. `replay-or-query` and `record` append a new record from a new decider call. A scheduled refresh is how a stale verdict gets a new answer. CI in `replay` mode does not call the model to bless the stored one.

Inside one run, the run memo gives a retry the answer the first attempt drew. A retry cannot draw a new answer until the state, the decider or the model actually changes.

## 5.6 Config

`defineConfig` only types the object. `loadConfig` executes `jevy.config.ts`, then `.mts`, `.js`, or `.mjs`, using Node's type stripping (on by default from Node 22.18, which is the minimum), and `parseConfig` checks the result. Unknown keys throw. A missing file throws. Config has no built-in decider: nothing is sent to any model until the project names one or a test passes an override. `decider: "kev"` is the one-line local switch. `selectDecider(config, "kev")` is the per-test override; `test.use({ decider })` in Playwright (§6.2) calls it. An override to the decider the project already selects keeps the project's model pin; an override to a different decider uses that decider's own configured model. An override never reuses the fallback list. Fallback ids are checked and stored. Nothing calls them.

A `jevy.config.ts` in a CommonJS project is compiled to CommonJS (by Playwright in a test worker, or by a bundler), and Node 22 hands it over as `{ default: { __esModule: true, default: config } }`. `loadConfig` unwraps that one shape; a plain `module.exports = { default: … }` is read as written and refused.

When Jev is selected and unconfigured, the pin is `jev-1.14.0`, the base URL is `https://api.typesafe.ai`, and the key is read later from `TYPESAFE_API_KEY`. The loader stores that name and does not read the value. Kev defaults to `kev-4b@v1.0` at `http://127.0.0.1:8009`. An LLM decider requires `deciders.llm.adapter.complete` and an explicit `model`.

`jev-latest` and `jev-preview`, including a `~typesafe/` or other author prefix, are rejected unless `deciders.jev.allowMovingAlias` is true. A Jev base URL must be https and one of `https://api.typesafe.ai`, `https://openrouter.ai/api`, or `https://ai-gateway.vercel.sh/typesafe`. Kev accepts any http(s) URL without credentials. Config rejects a look-alike host before an adapter exists.

`cache.dir` defaults to `.jevy/decisions`. `cache.mode` is `replay` when `CI` is set and is not `""`, `"0"`, or `"false"`; otherwise `record`. `cache.store` is rejected; a project that wants its records somewhere else implements `DecisionStore` (§5.5). `ci.needsReview` defaults to warn on pull requests and fail on `main`.

`toSatisfy.blocking` defaults to `false`: a `toSatisfy` verdict is reported and does not change the exit code. Set it to `true` and a `fail` fails the test, and `needs-review` follows `ci.needsReview` (§6.2). `toSatisfy` must be an object, `blocking` must be a boolean, and any other key under `toSatisfy` is rejected. The resolved config always sets `toSatisfy.blocking`. It is the only blocking switch: a per-test or per-assertion `false` would quietly weaken a test, so there is none.

`protect`, `checks` and `guard.tests` are lists of strings for the guard and the hooks (§7). The loader checks their shape, and refuses a glob the guard's matcher could not honour, and an empty `guard.tests`, which would compare no file at all. The guard and the hooks do not use the loader: they read the same keys from the file's text, because loading a config means running it.

`web3` is optional. When present, `driver` defaults to `"mock"` and `allowMainnetSigning` defaults to false. A known mainnet chain id adds a warning. The wallet pack does not exist yet; the warning records the intended refusal. `privateKeyEnv` and `rpcUrlEnv` must be variable names. A pasted key fails validation. `snapshotOptionsFromConfig` passes the loaded redact rules and normalisation into the hash.

`parseConfig` rejects rules that could never settle. Redaction fails closed when a second pass still changes the text, so these would otherwise fail every snapshot at run time:

- A `redact` pattern (bare RegExp or `{ pattern }`) that can match an empty string. This includes zero-length matches such as `\b` or a lookahead, found by probing a sample text.
- A rule set under which `[REDACTED]`, or any rule's `replacement`, would be redacted again, for example `/RED/`. The error names the rule, or the built-in pattern, and whose replacement it matched.
- A `normalise.replace` pattern that can match an empty string, or that matches its own placeholder.
  These checks build a fresh expression without the `g`, `y` and `d` flags, so a rule's `lastIndex` neither affects the check nor is changed by it. `findRedactionConflict(rules)` is exported for tools that build rule sets themselves.

A config that loads today:

```ts
// jevy.config.ts
import { defineConfig } from "@jevyjs/core";

export default defineConfig({
  decider: { use: "llm", fallback: ["kev"] }, // shorthand: decider: "llm"
  deciders: {
    llm: { adapter: myLlmAdapter, model: "provider/model-id" },
    kev: { baseUrl: "http://127.0.0.1:8009", model: "kev-4b@v1.0" },
    jev: { apiKeyEnv: "TYPESAFE_API_KEY" }, // pinned to jev-1.14.0 unless a model is given
  },
  thresholds: { pass: 0.8, fail: 0.5 }, // replace with eval output
  cache: { dir: ".jevy/decisions" }, // mode: replay when CI is set, record otherwise
  ci: { needsReview: { pr: "warn", main: "fail" }, mainBranch: "main" },
  toSatisfy: { blocking: false }, // true: a fail fails the test
  redact: [/ORDER-\d+/, { role: "textbox", name: /backup code/i }],
  web3: {
    driver: "mock",
    chain: { id: 11155111, rpcUrlEnv: "SEPOLIA_RPC_URL" }, // or { fork: { rpcUrlEnv: "FORK_SOURCE_RPC_URL" } }
    account: { privateKeyEnv: "JEVY_TEST_PRIVATE_KEY" },
    policy: "./wallet-policy.ts",
    allowMainnetSigning: false,
  },
  protect: ["docs/test-plan.md", "tests/payments/**"], // an agent must not change these without a person
  checks: ["pnpm lint", "pnpm typecheck", "pnpm test"], // what `jevy hook stop` runs
  guard: { tests: ["e2e/**/*.ts", "**/*.spec.ts"] }, // files `jevy guard` compares as tests
});
```
