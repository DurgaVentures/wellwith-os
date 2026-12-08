# Firestore security rules workflow

## Source of truth

- Edit `firestore.rules.src` only. It is the readable, reviewed source.
- `firestore.rules` is generated and consumed by Firebase CLI and the Firestore Emulator. Do not edit it directly.

After changing the readable rules source, run:

```bash
npm run rules:build
npm run rules:check
npm run test:rules:emulator
```

Commit both `firestore.rules.src` and the generated `firestore.rules` artifact.

## Deployment safeguards

The pull-request and production workflows:

1. Verify that the generated artifact matches the readable source.
2. Enforce a 250,000-byte readable-source budget and a 160,000-byte generated-artifact budget.
3. Run the complete Firestore Emulator suite and the focused invoice-edit suite.
4. Run Firebase's non-releasing syntax validation.
5. Release Firestore rules before deploying the GitHub Pages application.

The Firebase CLI dry run does not enforce the compiled-executable size limit. The actual Firebase release is the authoritative check. If Firebase rejects a ruleset, the release fails and the Pages deployment is blocked; the previously active Firestore rules remain in place.

## Why the generated artifact is compact

The build script removes comments and non-semantic whitespace while preserving quoted strings and token boundaries. This keeps the reviewed source readable while reducing the deployment input. The Emulator tests run against the exact generated artifact that is deployed.
