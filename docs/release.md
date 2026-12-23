# Releasing Open Circuit

How a version of Open Circuit is numbered, written up, built, checked and published for **Windows**.
It follows the [Stage 18 contract](contracts/stage-18-distribution.md); where this page and the
contract differ, the contract wins and this page is wrong. Nothing here changes the simulation, the
editor or any file format.

**Who does what.** Engineers prepare the release (sections 1 to 4). Only the **project owner**
publishes a release and holds the signing material (sections 5 and 6). The workflow drafts a release;
**no workflow and no agent publishes one.**

## 1. Versions

- The version is `MAJOR.MINOR.PATCH` with optional pre-release identifiers (`0.3.0-rc.1`), as in
  [Semantic Versioning](https://semver.org/). While the major version is 0, a minor increment may
  change behavior or the file format (with the migrations the format contracts already require) and a
  patch increment only fixes defects.
- The single source of truth is `version` in `[workspace.package]` of the root `Cargo.toml`. The same
  version must be in `package.json`, `crates/app/package.json` and `crates/app/tauri.conf.json`.
  `pnpm version:check` (also run by CI on every pull request) fails when they differ.
- Releasing starts with **one reviewed pull request** that changes the version in those four places
  and adds the changelog section (section 2).
- The project schema version (4 today) and the assignment version are **not** the application
  version. A release note says when a release changes either.

## 2. Changelog and release notes

1. List what changed since the previous tag, drafted from the merged pull requests (needs the GitHub
   CLI, signed in):

   ```bash
   node scripts/release-notes.mjs draft --version 0.2.0 --since v0.1.0
   ```

   For the first release there is no tag: use `--since-date YYYY-MM-DD` or omit `--since`. The draft
   groups the pull requests by the type prefix of their titles (`feat`, `fix`, `docs`, `test`, `ci`,
   and the rest under "Other changes"), each line with its pull request link.
2. Edit the draft into prose and put it into `CHANGELOG.md`, under a heading `## [0.2.0] - YYYY-MM-DD`
   (the layout of Keep a Changelog), above the older sections.
3. The section must also say:
   - the **stages whose acceptance record** the release contains (`docs/acceptance/`);
   - whether the **project or assignment format changed**, and the migration;
   - any **removed behavior**;
   - the Windows warning in section 3 and whether a Tauri update signature is included.
4. The release workflow reads the section with `node scripts/release-notes.mjs extract --version 0.2.0`
   and fails a tag build when `CHANGELOG.md` has no section for that version. It adds the SHA-256 of
   the installer to the body of the draft. Stable updates use the changelog text as the notes in `latest.json`.

## 3. The release workflow

The [release workflow](../.github/workflows/release.yml) runs checks and the full test
suites, then selects one Windows build. Both use frozen dependencies, check lock files,
scan artifacts for secrets and record SHA-256 checksums. A fresh runner checks the
checksums, installs, launches and uninstalls the application, and checks file preservation.
Only a tag push can create a draft, after a second checksum check.

- **Stable tag** (for example `v1.2.3`). The protected `stable` job compiles without
  secrets. Only the Tauri bundle step receives the signing credentials. CI generates
  `latest.json` and runs `cargo run --locked --release -p open-circuit-app --example verify_update`
  to verify the exact installer, signature, tag, signed version and manifest against the
  committed public key. Any failure stops the release. The draft includes the installer,
  its detached signature, the manifest and checksums.
- **Pre-release tag** (for example `v1.2.3-rc.1`) or **dry run**. The `build` job never
  signs or creates a manifest. A preview draft includes the installer and checksums.

| Trigger | What happens |
| --- | --- |
| Push of a tag `v*` | Real release: verify, build, smoke, draft. The tagged commit must be on `main` and the tag must be `v` plus the version of the files. |
| `workflow_dispatch` (Actions, Release, Run workflow) | **Dry run:** the same verify, build and smoke, no release object; the installer is kept as a workflow artifact for 7 days. |
| A pull request that changes the release files | The same dry run, so the pipeline is tested before it is used. It has no secrets. |

Never promote a preview to stable. Publish a new stable tag through the verified workflow.

**Stable release requirements** under [ADR 0003](adr/0003-windows-update-signing.md)
apply even while Authenticode is deferred. Include this warning in every release without it:

> This installer has no Windows publisher signature. Windows may display an unknown
> publisher or SmartScreen warning or block installation.

For stable releases, the Tauri signature protects in-app updates. It does not identify
the publisher to Windows during a manual installation.

## 4. Checklist

Copy this list into the release pull request or issue and tick it. List pending acceptance items in the notes. Mandatory signing checks cannot be waived.

- [ ] **Version and notes.** The version is changed in the four places and `pnpm version:check`
      passes; the `CHANGELOG.md` section is written as in section 2 and reviewed.
- [ ] **Acceptance records.** Every stage the release claims has its record in `docs/acceptance/`;
      the pending items of each record are closed or named in the notes.
- [ ] **Notices.** Check the installed `THIRD-PARTY-NOTICES.txt` and review any dependency licence changes (section 8).
- [ ] **CI.** CI is green on Windows, Ubuntu and macOS for the release commit.
- [ ] **Dry run.** A dry run of the same commit (`workflow_dispatch`) passed, and its installer was
      installed, run and uninstalled by hand on a clean Windows machine. The update path cannot be
      tried on a dry run; it is tried after publishing (the last item).
- [ ] **Tag.** The tag `vX.Y.Z` is created on the release commit of `main` by the project owner or a
      maintainer they named. Tags `v*` are protected and are never moved or deleted once a release uses
      them.
- [ ] **Stable releases only, mandatory.** Confirm the updater key and both offline backups.
      Require CI verification of the installer signature and signed version against the
      committed key, tag and manifest (contract section 5.2). Check the draft contains the
      verified installer, its .sig file and latest.json. Stop on any missing or failed check.
- [ ] **Draft.** The workflow's draft release exists; its checksums and notes are reviewed.
- [ ] **Publish.** The project owner publishes the draft. Only published stable releases enter the update channel.
- [ ] **After stable publication.** Record the clean Windows update from the previous stable
      version. Record the first stable version as the baseline. Keep #244 pending until a
      verified update and manual rollback have both been demonstrated.

## 5. What only the project owner can do

These are decisions and settings of the contract (section 12) that engineering cannot make:

- **The `release` environment** with required reviewers, and **protection of the tags `v*`**
  (decision 8). The stable build and tag draft both require environment approval.
- **Windows publisher signing** is deferred to #480 and does not block stable releases.
- **The updater key**: generating it offline, keeping two offline backups, and storing the private key
  and its password only as secrets of the `release` environment (decision 2).
- **Automatic checks are opt-in** (decision 4), the offline WebView2 installer (decision
  3), and publishing every release (decision 7).

## 6. Withdrawing a bad release

In this order (contract section 7): (1) **stop new installs**: delete the release or mark it a
pre-release, so that GitHub's "latest" points at the previous stable release; (2) **roll forward**:
publish a new patch version with the fix or a revert; (3) **direct users** who cannot wait to install
the previous installer from its release page by hand (their files and the application data are never in
the install directory, and a project saved by a newer format is refused by an older application with
the message the format contracts define). The updater never moves backward and downgrades are not
enabled. Every release keeps its installer and checksums on its release page.

### Manual rollback test on clean Windows

Use a disposable Windows account with no existing install. Verify both installers against
their release checksums. Run the following in PowerShell with the newer installer first
and the previous stable installer second (replace both example paths).

```powershell
./scripts/smoke-installer.ps1 -Installer C:\test\newer.exe -RollbackInstaller C:\test\previous.exe
```

Record both versions, warnings, launch and file preservation in the Stage 18 acceptance
record. A blocked install or unchanged version fails the test. Also exercise the actual
in-app update separately before claiming #244.

## 7. Dry runs

A dry run is recorded here before the first real release. Add one row per recorded run.

| Date | Run | Commit | What it checked | Installer SHA-256 | Result |
| --- | --- | --- | --- | --- | --- |
| 2026-11-29 | [pull request run 46260989857](https://github.com/SWOFART/open-circuit/actions/runs/46260989857) | `e9213944` | The first run of the workflow (the pull request that introduced it, #347): verify (checks and the full test suites), build of `Open Circuit_0.1.0_x64-setup.exe` (4.40 MiB) from the frozen lock files, the secret-shape search of what is published (none found), and the install, run and uninstall job on a fresh `windows-latest` runner. The `draft` job was skipped, as designed for anything but a tag. | `e735d64a40e70078455256441ea8be5241e2368573ab2a6a593838616a3ad4b1` | All of verify, build and smoke succeeded. Not covered: the `draft` job (it runs only for a tag), signing and the update path (issue #242), and an installation on a clean machine by hand. |

The same installer was also built and checked on a developer machine (Windows 11): silent install to
a directory of its own, the main window "Open Circuit" appeared, silent uninstall removed the program
and its entry in the list of apps and left a file of the user and the application data in place. The
uninstaller has a "Delete the application data" box, unchecked by default.

### 0.2.0 preparation

On 2026-12-23 the local unsigned Windows x64 build for #243 produced a 5,849,598-byte
NSIS installer (SHA-256 `418b0ad3419ceb2033881020577d7d8f408ea55737f43b956b2787a107599dca`).
The extracted dependency notices matched the generated file byte for byte (268 Rust
and 17 JavaScript packages). The font licence was present and the artifact scan passed.
This check covered packaging only. Record the release commit's Actions dry run and clean
Windows observations separately before tagging. The earlier [#479 dry run](https://github.com/SWOFART/open-circuit/actions/runs/50939683172)
passed verification, build and smoke on the preview version and did not exercise signing.

## 8. Dependency notices and release evidence

Run `pnpm install --frozen-lockfile` and `pnpm release:notices` from the repository root
before building a local NSIS installer. Both release jobs do this before bundling.
The generator reads the locked Cargo graph for normal dependencies of the Windows x64
app and the installed pnpm production tree, including transitive packages. It collects
the licence and notice files into `target/THIRD-PARTY-NOTICES.txt`. The release configuration
installs it beside the executable and the font licence. The smoke test requires both
dependency sections.

Some archives omit their licence file. The generator reads the MPL notice in the selectors
source and fetches other missing texts from pinned upstream revisions over HTTPS. Network
access is required. A missing notice or checksum mismatch stops packaging. On dependency
upgrades, review the licence terms and the corresponding upstream revision before updating
a version or digest in `scripts/release-notices.mjs`. This inventory does not assess licence
compatibility.

- **Stable release rehearsal.** [The v0.1.0 tag run](https://github.com/SWOFART/open-circuit/actions/runs/46485392169)
  produced an unsigned preview. A tagged rehearsal with verified Tauri artifacts remains pending.

## 9. What a user sees of an update

Help offers **Check for updates…** for a single request. **Check for updates automatically**
is off by default. Enable it to check when due at startup or while running, at most once
per 24 hours. GitHub sees the IP address. The application sends no user identifier.
Manual checks always show their result and leave the preference unchanged. An automatic check says nothing when there is no update or it fails, and does
not interrupt another dialog. A found update is shown with its notes and the choices **Install** and
**Later**; **Later** is not repeated for that version the same day. With unsaved changes the dialog
offers **Save and install**, because the application closes when the installer runs. Nothing is
installed without the choice. The web view cannot name a URL or a file; it only asks the application
to check and to install the update the last check found (`crates/app/src/updates.rs`).
