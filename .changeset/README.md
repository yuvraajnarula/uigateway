# Changesets

This repository uses [Changesets](https://github.com/changesets/changesets) to
track unreleased changes and automate versioning and the changelog.

## For contributors

Add a changeset with every user-facing change (feature, fix, breaking change):

```bash
npx changeset
```

Pick the bump type (patch / minor / major) and write a one-line summary. Commit
the generated `.changeset/*.md` file with your change. The version workflow
opens a "Version Packages" pull request that consumes the pending changesets,
bumps `package.json` and updates `CHANGELOG.md`.

## For maintainers

1. Merge the "Version Packages" pull request (or run `npx changeset version`
   locally and push the result).
2. Tag the release (`git tag vX.Y.Z && git push --tags`). The `release` workflow
   publishes to npm with provenance and uploads the SBOM.

See `CONTRIBUTING.md` for the full release flow.