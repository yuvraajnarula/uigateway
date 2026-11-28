# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | :white_check_mark: |

## Reporting a Vulnerability

Please report security vulnerabilities to opensource@yuvraajnarula.com.

Do not open a public GitHub issue for security concerns. We will acknowledge
your report within 48 hours and provide an initial assessment within 7 days.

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

## Disclosure Policy

We follow coordinated disclosure. Once a fix is ready, we will:

1. Publish a security advisory on GitHub.
2. Release a patched version to npm.
3. Credit the reporter (unless they wish to remain anonymous).
