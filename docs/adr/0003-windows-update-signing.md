# 0003. Require signed Tauri updates and defer Windows publisher signing

**Status** Accepted by the project owner for Stage 18.

## Context

The original [distribution contract](../contracts/stage-18-distribution.md) required two
signatures. The project is deferring the cost of a Windows publisher certificate.

## Decision

Stable Windows releases may ship without Authenticode. Every stable installer must carry
a detached Tauri signature. CI must verify the exact installer against the committed
public key and match the signed version to the tag and manifest before drafting a stable
release. The native updater independently verifies the signature and version before
installation. Keep the existing key custody, review and manual publication requirements.

## Alternatives

Waiting for Authenticode would keep distribution limited to previews. Allowing updates
without a verified Tauri signature would remove the application's check on downloaded code.

## Consequences

The initial browser download has no Windows publisher signature. Windows may warn or
block installation. Disclose this in release notes and record the result on clean Windows.
Track Authenticode separately in [#480](https://github.com/SWOFART/open-circuit/issues/480).
Previews remain outside the update channel. The owner can withdraw a release and publish
a corrective patch. Returning to an older installer is a manual operation.
