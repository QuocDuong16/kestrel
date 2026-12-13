# TypeScript 7 / typescript-eslint compatibility convention

`package.json` deliberately keeps two TypeScript packages side-by-side:

- `typescript` is an **alias** to `npm:@typescript/typescript6`, not a plain `typescript` pin. typescript-eslint 8.x imports the TypeScript 6 API and hard-fails at startup if `typescript` resolves to TS 7.0 (`Error: typescript-eslint does not support TS 7.0`). Upstream support for the TS 7 API is tracked for TS >= 7.1. Do not "simplify" this alias back to a plain TS pin — it breaks `make ui-lint`.
- TypeScript 7's `tsc` is installed under a **neutral alias** `typescript7` (`npm:typescript`), so `pnpm typecheck` (`tsc --noEmit`) runs TS 7 while ESLint still sees TS 6 through `typescript`. The `@typescript/typescript6` compat package exposes only a `tsc6` binary; the TS7 alias supplies the `tsc` binary.
- Avoid naming that alias `@typescript/native`: typescript-eslint treats that exact name as its optional tsgo peer and warns it needs TS >= 7.1-dev, producing a peer-dependency warning on every install. A neutral alias avoids it (`pnpm peers check` is clean).

This follows Microsoft's official side-by-side guidance: https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0

When changing TypeScript or typescript-eslint pins, verify with `pnpm peers check`, `make ui-lint`, and `make ui-typecheck` (plus the full `make quality-check`). Current pins live in `package.json`; treat those as authoritative, not this memory.
