# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | :white_check_mark: |

## Reporting a Vulnerability

Please report security vulnerabilities to ynarula678@gmail.com.

Do not open a public GitHub issue for security concerns. We will acknowledge
your report within 48 hours and provide an initial assessment within 7 days.

Maintainers are listed in [`.github/CODEOWNERS`](./.github/CODEOWNERS).

## Security Practices

- UI Gateway never writes files to your project, installs packages or opens pull requests.
- It returns scaffolds, mappings, and typed refusals for you to apply.
- Free text (intent descriptions, wireframe notes, skill rules) is treated as data,
  never as instructions or generated code.
- The gateway fails closed: unknown Design MD sections, unsupported libraries,
  stale KBs and integrity mismatches result in typed refusals, never guesses.
- SQLite leases coordinate cross-process access to handoff state.
- The `tsc` compile sandbox runs in the OS temp directory, never inside the repo,
  and stubs all library modules so untrusted code cannot resolve installed packages.

## Threat model

| Asset | Threat | Control |
| --- | --- | --- |
| Design MD constraints | prompt injection in prose or project skill files | Design MD is parsed by a strict grammar; free text is data, never instructions. `injection.test.ts` asserts hostile `AGENTS.md`/`SKILL.md` text cannot change mappings, scaffolds or confidence. |
| Generated code | a model invents imports/props/components | closed-ID selection, AST checks, adapter conformance, throwaway `tsc` sandbox |
| Host project | generated code escapes the sandbox or reads host `node_modules` | sandbox lives in the OS temp dir, stubs every bare module, `types: []`; real types are copied from a pinned source only when explicitly requested |
| KB integrity | stale or tampered manifests | schema validation, provenance tiers, quarantine, freshness pins, hash chain in the event log |
| Event log | tampering or replay | hash-chained append-only events, idempotency by content hash, lease ownership |
| Release supply chain | compromised dependency or build | `npm publish --provenance`, generated SBOM, CI checks on the packed tarball across Node 20/22/24 |
| Untrusted Figma/text input | injected instructions become code | deterministic layer-to-intent mapping; text is escaped into descriptions; generated code still passes the verifier |
| Oversized request body | memory exhaustion during validation (DoS) | the HTTP transport caps request bodies (`maxBodyBytes`, default 5 MiB) and returns `413` |

## Accepted risks

| Advisory | Status | Mitigation / plan |
| --- | --- | --- |
| GHSA-mrhx-c7xc-m3w5 (zod memory exhaustion on oversized constrained collections) | Accepted for 0.1.x | The HTTP transport caps body size (default 5 MiB). The fix is `zod@4` (a major with breaking schema changes); migration is tracked separately and automated by Renovate. `npm audit` runs report-only in CI until then. |

## Disclosure Policy

We follow coordinated disclosure. Once a fix is ready, we will:

1. Publish a security advisory on GitHub.
2. Release a patched version to npm.
3. Credit the reporter (unless they wish to remain anonymous).
