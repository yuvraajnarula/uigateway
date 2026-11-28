# Telemetry

`packages/kb/src/telemetry.ts` records drift data locally. It is not sent
anywhere.

## What is recorded

- project root (local path), timestamp;
- framework and styling systems;
- detected libraries and versions;
- local component names/files/import paths;
- component usage: component id, import path, usage count, files, prop values.

## What is not recorded

- source code bodies, text content, user input;
- environment variables, tokens or credentials;
- network destinations.

## Opt-in only

`scanProjectTelemetry`, `detectDrift`, `saveTelemetry` and `loadTelemetry` are
library functions; nothing calls them on the gateway path. Any future network
upload must be a separate, explicit opt-in with a documented endpoint and
retention policy. `docs/metrics.md` is the only place eval telemetry is
published, and it records metrics, not project contents.
