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
- The project schema version (3 today) and the assignment version are **not** the application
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
   - whether the installer is **signed**, or an unsigned preview.
4. The release workflow reads the section with `node scripts/release-notes.mjs extract --version 0.2.0`
   and fails a tag build when `CHANGELOG.md` has no section for that version. It adds the SHA-256 of
   the installer to the body of the draft. The same text is the `notes` of the update file
   (`latest.json`) once updates exist (issue #242).

## 3. The release workflow

`.github/workflows/release.yml` has four jobs: **verify** (the checks of CI and the full test
suites, which the pull-request CI does not run), **build** (the NSIS installer on `windows-latest`
with `pnpm install --frozen-lockfile` and `--locked`, a check that the lock files are unchanged, a
SHA-256 file, and a search of what is published for the shapes of keys and tokens), **smoke** (on a
fresh runner: silent install, start, the main window appears, uninstall, the program is gone and a
file of the user is not) and **draft** (a tag only: a GitHub **draft pre-release** with the installer,
its checksum and the notes).

| Trigger | What happens |
| --- | --- |
| Push of a tag `v*` | Real release: verify, build, smoke, draft. The tagged commit must be on `main` and the tag must be `v` plus the version of the files. |
| `workflow_dispatch` (Actions, Release, Run workflow) | **Dry run:** the same verify, build and smoke, no release object; the installer is kept as a workflow artifact for 7 days. |
| A pull request that changes the release files | The same dry run, so the pipeline is tested before it is used. It has no secrets. |

Until signing exists (issue #242) every draft is a **pre-release** whose notes say it is an unsigned
preview; the updater never offers a pre-release.

## 4. Checklist

Copy this list into the release pull request or issue and tick it. A release does not go out with an
open item that is not named in the notes.

- [ ] **Version and notes.** The version is changed in the four places and `pnpm version:check`
      passes; the `CHANGELOG.md` section is written as in section 2 and reviewed.
- [ ] **Acceptance records.** Every stage the release claims has its record in `docs/acceptance/`;
      the pending items of each record are closed or named in the notes.
- [ ] **CI.** CI is green on Windows, Ubuntu and macOS for the release commit.
- [ ] **Dry run.** A dry run of the same commit (`workflow_dispatch`) passed, and its installer was
      installed, run and uninstalled by hand on a clean Windows machine. The update path cannot be
      tried on a dry run; it is tried after publishing (the last item).
- [ ] **Signing** (from issue #242). The signing material is in place, the updater private key and its
      two offline backups are confirmed, and the signature checks passed.
- [ ] **Tag.** The tag `vX.Y.Z` is created on the release commit of `main` by the project owner or a
      maintainer they named. Tags `v*` are protected and are never moved or deleted once a release uses
      them.
- [ ] **Draft.** The workflow's draft release exists; its checksums and notes are reviewed.
- [ ] **Publish.** The project owner publishes the draft. (This is what makes the updater offer it,
      once updates exist, for a stable release.)
- [ ] **After publishing.** The update path is tried from the previous release on a clean machine and
      the result is recorded.

## 5. What only the project owner can do

These are decisions and settings of the contract (section 12) that engineering cannot make:

- **The `release` environment** with required reviewers, and **protection of the tags `v*`**
  (decision 8). The `draft` job names the environment; until it has reviewers the job is not gated
  (it holds no secret today, and only drafts a pre-release).
- **The Windows signing arrangement** and the identity validation it needs (decision 1).
- **The updater key**: generating it offline, keeping two offline backups, and storing the private key
  and its password only as secrets of the `release` environment (decision 2).
- **The default of the automatic update check** (decision 4), the offline WebView2 installer (decision
  3), and publishing every release (decision 7).

## 6. Withdrawing a bad release

In this order (contract section 7): (1) **stop new installs**: delete the release or mark it a
pre-release, so that GitHub's "latest" points at the previous stable release; (2) **roll forward**:
publish a new patch version with the fix or a revert; (3) **direct users** who cannot wait to install
the previous installer from its release page by hand (their files and the application data are never in
the install directory, and a project saved by a newer format is refused by an older application with
the message the format contracts define). The updater never moves backward and downgrades are not
enabled. Every release keeps its installer and checksums on its release page.

## 7. Dry runs

A dry run is recorded here before the first real release. Add one row per recorded run.

| Date | Run | Commit | What it checked | Installer SHA-256 | Result |
| --- | --- | --- | --- | --- | --- |
| 2026-11-29 | [pull request run 46260989857](https://github.com/SWOFART/open-circuit/actions/runs/46260989857) | `e9213944` | The first run of the workflow (the pull request that introduced it, #347): verify (checks and the full test suites), build of `Open Circuit_0.1.0_x64-setup.exe` (4.40 MiB) from the frozen lock files, the secret-shape search of what is published (none found), and the install, run and uninstall job on a fresh `windows-latest` runner. The `draft` job was skipped, as designed for anything but a tag. | `e735d64a40e70078455256441ea8be5241e2368573ab2a6a593838616a3ad4b1` | All of verify, build and smoke succeeded. Not covered: the `draft` job (it runs only for a tag), signing and the update path (issue #242), and an installation on a clean machine by hand. |

The same installer was also built and checked on a developer machine (Windows 11): silent install to
a directory of its own, the main window "Open Circuit" appeared, silent uninstall removed the program
and its entry in the list of apps and left a file of the user and the application data in place. The
uninstaller has a "Delete the application data" box, unchecked by default.

## 8. Not decided yet

- **The licence notices of the dependencies** (contract section 2): the installer carries `LICENSE`
  and the font licence; the tool that gathers the notices of the Rust and JavaScript dependencies is
  not chosen. This is a decision for the owner and the Application workstream.
- **The first real release rehearsal.** The `draft` job has run only as far as a dry run can reach; the
  first tag will exercise it, with the owner's `release` environment configured (section 5).

## 9. What a user sees of an update

Help has **Check for updates…** and **Check for updates automatically** (on by default, the
recommendation of decision 4 of the contract, which the owner still has to accept). The application
checks once at start and then at most once a day while it is open, and the answer of a check the user
asks for is always shown. An automatic check says nothing when there is no update or it fails, and does
not interrupt another dialog. A found update is shown with its notes and the choices **Install** and
**Later**; **Later** is not repeated for that version the same day. With unsaved changes the dialog
offers **Save and install**, because the application closes when the installer runs. Nothing is
installed without the choice. The web view cannot name a URL or a file; it only asks the application
to check and to install the update the last check found (`crates/app/src/updates.rs`).
