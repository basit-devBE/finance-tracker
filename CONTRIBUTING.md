# Contributing

Thanks for helping. This is a small project, so the process is light.

## How changes land

1. Fork the repo, or create a branch if you have access.
2. Make your change with tests.
3. Open a pull request against `main`. CI runs the tests, typecheck and lint, and the maintainer reviews it.

`main` is protected: nobody pushes to it directly, and every change goes through a pull request.

## Before you open a pull request

In `mobile/`:

```bash
npm test
npm run typecheck
npm run lint
```

- **New logic gets tests.** Pure logic lives in `src/lib/` with tests in `tests/lib/`. Database logic lives in `src/db/` and is tested against an in-memory node:sqlite database (`tests/helpers/nodeDb.ts`).
- **The spec moves with the code.** If you change a rule (how money, budgets, transfers or SMS are handled) or the schema, update `docs/data-model.md`. Schema changes need a migration in `src/db/schema.ts`, and a test checks the schema against the spec.
- **Money is whole pesewas** (integers) and times are milliseconds. Never use floats for money.
- **No network calls.** The app's promise is that data never leaves the phone. A change that adds a network request, analytics or a third-party SDK that phones home won't be merged.

## SMS samples: never real ones

The parser is built from *templates* of real formats with every personal detail replaced. When you add or report a format:

- Keep the exact wording, punctuation and order.
- Replace names (use e.g. `AKOSUA MENSAH`, `KWAME ASANTE`), phone numbers (`0241234567`, `0201234567`), amounts, balances, transaction IDs and references with made-up values.
- Never paste a real message into an issue, pull request, test or commit, even your own.

## Reporting bugs

Use the issue templates. For security problems, see [SECURITY.md](SECURITY.md) and report privately.
