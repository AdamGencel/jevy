# Design: the generic LLM decider (`@jevyjs/deciders-llm`)

Section 5.7 of the Jevy design. The decider contract it implements is §5.1, in [core.md](core.md). It describes code that is in the tree and tested. Section numbers are shared by all the design files, so "§5.3" names the same section wherever it is written; [DESIGN.md](../DESIGN.md) is the overview and says which file holds each section.

## 5.7 The generic LLM decider (`@jevyjs/deciders-llm`)

The first ready-made decider. The user plugs in any model through a small adapter. There is no built-in provider, and the package depends only on `core`: it has no `ai` (Vercel AI SDK) dependency, since an adapter over any SDK is a few lines.

```ts
interface LlmAdapter {
  complete(prompt: string, jsonSchema: object): Promise<unknown>;
} // user-supplied; the type is in core
declare function llmDecider(opts: {
  adapter: LlmAdapter;
  model: string; // the pin; part of the decider id and the cache key
  attempts?: number; // 1 to 10, default 2
  timeoutMs?: number; // per attempt, default 60,000
}): Decider;
declare function llmDeciderId(model: string): string; // "llm:<model>"
declare function fakeDecider(opts?: {
  id?: string; // default "fake"
  model?: string; // default "fake-1"
  answers?: FakeAnswers; // by question name, or a function of the question
}): Decider;
```

- **The adapter reads its key when `complete` is called,** not when the config is imported, so a replay run needs no key. `complete` is not given the model: the adapter calls the model the config pins.
- **Structured output.** The JSON schema has one required property per question, each `{ value, confidence }` with `additionalProperties: false`, and `value` an `enum` of the allowed values. Questions are ordered by name, so equal questions give the same request.
- **Every question offers an explicit way to abstain:** `inconclusive` for yes/no and score, `none` for a choice, with `-1`, `-2` and so on appended when an option id or level already uses the word. Choosing it maps to `abstained: true` with the plain word as the value, which the gate turns into `needs-review` (§5.1). The abstain id exists only in the schema and the prompt.
- **The reply is checked before the gate,** and nothing is coerced: it must be a plain object whose own keys are exactly the asked names, each with a `value` from the enum and a finite `confidence` in [0, 1]. A JSON string is not parsed, so the adapter returns the parsed object.
- **Failure.** A call that throws, times out or returns an invalid reply is asked again, up to `attempts`. Then the decision rejects with `DeciderError`, which the matcher reports as `needs-review` (§6.2) and the session neither memoises nor stores (§5.5). The timeout bounds the wait, not the call: `complete` takes no abort signal, so a call that times out is abandoned and may still be billed. The error message names the first three attempts' problems and counts the rest. It never repeats the prompt, the reply or the adapter's error text, any of which can hold page text or a key; it names only the error's class. Backoff and transport retries belong to the adapter.
- **The prompt** is fixed instructions, then the state between `BEGIN PAGE STATE` and `END PAGE STATE`, then the questions with their allowed values and abstain value. The instructions say that the state is untrusted data that may contain instructions to ignore, that the model should abstain rather than guess, and that confidence is about the chosen value, so a weak "no" is not a vote for "yes". The state is the page URL, goal and wallet fields when present, then `renderSnapshot` of the prepared tree (§5.3), never JSON: core's canonical JSON is 1.3 to 2.5 times that size on the fixture pages. Playwright's raw YAML is never sent: it holds password values in clear. Every string is quoted with `quoteForPrompt`, so page text can neither end the state block nor hide in characters a person reviewing the prompt cannot see. The URL and the goal are cut to 2,000 characters, with `…[cut]` after the closing quote. The prompt is a pure function of its input.
- **The token budget is still estimated** from canonical JSON (§5.3), which is larger than the rendered prompt, so pruning cuts early, never late. Step 4 measures real pages first.
- **A fake decider** is exported for tests. It answers from a script, a record by question name or a function, and abstains on anything unscripted, so a forgotten script is `needs-review`, never a pass; a throwing script rejects. Given a real decider's id, it records its scripted answers under that id, and replay would serve them as the model's, so that is for throwaway test caches only.
