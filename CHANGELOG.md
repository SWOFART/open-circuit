# Changelog

All notable changes to Open Circuit are recorded here, in the layout of
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project follows
[Semantic Versioning](https://semver.org/); the rules and the release procedure are in
[docs/release.md](docs/release.md).

A section is drafted from the merged pull requests with `node scripts/release-notes.mjs draft`
and edited into prose before the release tag. Its text is the body of the GitHub Release.

## [Unreleased]

- Each measuring instrument shows its reading above itself on the canvas, or its unit (V, A, W) while there is no reading; a wattmeter's name no longer crosses its circle (#484).
- Fixed: the LED is drawn with its two arrows and can be told from a diode; a lit LED adds a ring, and the name is written above the arrows (#486).
- Fixed: indicator LEDs behind an open contact no longer light and its wire no longer reads as live, and an LED put straight across a phase beside a motor no longer freezes the run (#483).
- Help has Check for updates and an automatic check (off by default, at most once a day after opt-in). A found update is shown with its notes and installed only when the user chooses Install.

## [0.1.0] - 2026-11-30

The first Windows preview of Open Circuit is a per-user x64 NSIS installer. The installer is unsigned.
Windows may warn about or block the download or installation. The release includes a SHA-256 checksum.
The preview is installed manually and is excluded from the stable automatic update channel.

- Draw and simulate electrical circuits, including control circuits and three-phase equipment.
- Inspect measurements and traces, and run sweeps, frequency-response and spectrum analyses.
- Create teaching assignments and document cabinets with terminal and wire numbers, sheets and bills
  of materials.

This initial release has no previous public version, format migration between releases, or removed
release behavior. It includes the [acceptance records for Stages 1–17](https://github.com/SWOFART/open-circuit/tree/v0.1.0/docs/acceptance), with platform
coverage and pending checks recorded in each stage. Stage 18 distribution acceptance is pending.
