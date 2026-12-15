# Working on Katzen

- Product context and plan: README.md and docs/adr/. Read the ADRs before changing architecture.
- Gateway lives in `gateway/`. Commands: `npm run typecheck`, `npm test`, `npm run dev`.
- UCP version is pinned in `gateway/src/ucp/profile.ts` and must match the `@ucp-js/sdk` version.
- Money is integer paise everywhere. Never use floats for amounts.
- Any new agent capability that can affect price, discount, stock claims, delivery promises or
  customer messaging must go through `core/policy.ts` with tests.
- Never commit secrets. Local config goes in `gateway/.env` (git-ignored).
- Suba (GitHub: SubashisGupta) reviews and merges every PR and approves production deploys.
