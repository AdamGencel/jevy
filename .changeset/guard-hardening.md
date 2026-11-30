---
"@jevyjs/cli": patch
---

Close holes a second review found in the guard and the agent hooks from step 2.

- The stop hook no longer hangs on a named pipe at the state file's path, and it gives up on the guard after a deadline instead of waiting for it.
- An agent can no longer turn the hooks off by writing to `node_modules/.bin/jevy`.
- A config that reaches `Object.prototype` through `Object.getPrototypeOf` or the `__defineGetter__` family stops the guard with exit code 2, as one that names `Object.prototype` already did.
- The pre-edit hook says which file imports a protected path when it blocks an edit to it.
