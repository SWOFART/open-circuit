# Changelog

All notable changes to Open Circuit are recorded here, in the layout of
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project follows
[Semantic Versioning](https://semver.org/); the rules and the release procedure are in
[docs/release.md](docs/release.md).

A section is drafted from the merged pull requests with `node scripts/release-notes.mjs draft`
and edited into prose before the release tag. Its text is the body of the GitHub Release.

## [Unreleased]

- Added time relay examples and a time relay test board. The star-delta, flashing lamp, pulse
  and relay latch examples are drawn with the supply at the top and branches running down.
  Contacts of pulse relays are drawn as wiping contacts, and the duplicate "Start and stop"
  example built on one combined contactor part is gone.

- Simulations with two three-phase motors run about twice as fast. The application now
  uses the mimalloc memory allocator, and the Engine makes fewer copies in each internal
  step. Results are unchanged (#517).

## [0.2.1] - 2026-12-23

- Fixed the buttons, fields and lists in Drawing documentation, Terminals and wire
  numbers, and Multimeter. They now follow the selected light or dark theme. Probe
  coordinates share a row, and drawing export formats sit together.

This Windows x64 patch follows v0.2.0. No commands were removed. Projects and
assignments need no migration. The installer has no Windows publisher signature.
Windows may warn or block installation. In-app updates use a verified Tauri signature.

The [acceptance records](https://github.com/SWOFART/open-circuit/tree/v0.2.1/docs/acceptance)
for Stages 1–17 and 19 retain their documented limitations. Stage 18 update and
rollback checks on clean Windows remain pending.

## [0.2.0] - 2026-12-23

The first stable Windows x64 release follows the v0.1.0 preview. Install it manually.
The installer has no Windows publisher signature. Windows may show an unknown publisher
or SmartScreen warning or block installation. In-app updates use a verified Tauri signature.

- The new menu bar, toolbar and panels put editing and simulation controls together. Resize
  the oscilloscope, navigate with a touchpad, and rotate or mirror a selection before pasting.
- Draw change-over switches and push buttons and a three-terminal induction motor. Inspect
  energized wires and read instruments directly on the drawing.
- Each measuring instrument shows its reading above itself on the canvas, or its unit (V, A, W) while there is no reading; a wattmeter's name no longer crosses its circle (#484).
- Fixed: the LED is drawn with its two arrows and can be told from a diode; a lit LED adds a ring, and the name is written above the arrows (#486).
- Fixed: indicator LEDs behind an open contact no longer light and its wire no longer reads as live, and an LED put straight across a phase beside a motor no longer freezes the run (#483).
- Help has Check for updates and an automatic check (off by default, at most once a day after opt-in). A found update is shown with its notes and installed only when the user chooses Install.

The installer includes third-party notices. Project schema 4 and assignment schemas 1
and 2 are unchanged. No migration is needed. Older versions may reject drawings that use
new parts. No previously released commands were removed.

[Acceptance records](https://github.com/SWOFART/open-circuit/tree/v0.2.0/docs/acceptance)
cover Stages 1–17 and 19 with limitations recorded in each, including pending native
platform and keyboard checks. Stage 18 remains pending until an update from this baseline
and manual rollback have been demonstrated on clean Windows.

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
