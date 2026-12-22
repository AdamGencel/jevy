// Jevy's own config, for work on Jevy itself. The hooks and the guard read it
// as text and never run it, so it imports nothing.
export default {
  // What the stop hook in .claude/settings.json runs, in this order: lint and
  // the tests import the built packages.
  checks: ["pnpm build", "pnpm lint", "pnpm typecheck", "pnpm test"],
  // One edit to these could switch the hook off, so a person looks first.
  protect: [".claude/settings.json"],
};
