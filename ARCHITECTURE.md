# Architecture

How FamDM works, and why it is shaped this way. [README.md](README.md) covers installing, running,
and using it; [ADR.md](ADR.md) keeps the decisions that had a real alternative, and the ideas still
open.

## Reading this document

This file is written in the present tense and describes the system as it stands. There is no
archaeology here: when a decision is worth remembering after it has settled, it lives in
[ADR.md](ADR.md) and this file simply describes the result.

Code points here rather than restating any of it. A comment in the source carries what must hold at
that line — units, bounds, invariants, the reason a guard exists — and cites a section by anchor
when the reader needs the shape of the thing:

```
// Patch counts commits since the release line moved. See ARCHITECTURE.md#app-version.
```

Two reference forms are used, and the docs guard fails the suite if either stops resolving:

| Form                       | Means                        |
| -------------------------- | ---------------------------- |
| `ARCHITECTURE.md#<anchor>` | a section of this file       |
| `ADR-NNN`                  | an entry in [ADR.md](ADR.md) |

Headings here stay short, plain, and ASCII so their anchors are predictable and survive an edit to
the prose beneath them. Renaming one means fixing its citations in the same change.

## System shape

FamDM turns a device spec into one configuration profile and, when asked, installs that profile on a
supervised iPad with `cfgutil`.

Authoring is editing a YAML file under `fleet/`. Build reads that file and, when the spec names a
Wi-Fi network, the passwords in the secrets file. It validates both, compiles one `.mobileconfig`,
and writes it under `dist/`. Apply does that and then runs `cfgutil install-profile`, passing the
supervision certificate, the supervision key, and the device's ECID. When the spec names packages,
it then runs `cfgutil install-app` once per IPA.

The command line is the only adapter this version ships. It parses arguments, loads files, and calls
`build` or `apply` in [src/actions.ts](src/actions.ts). A web UI or a REST API would be a second
adapter over those same actions (ADR-005): the same schema, summaries rather than profile XML, still
on this Mac, still installing with `cfgutil`. This version opens no socket.

FamDM does not enroll a device in MDM, speak APNs, or use declarative device management. It does not
erase or supervise a device; that stays a manual step in Apple Configurator. It installs an App
Store app only from a local IPA the spec names, and it does not download one. It does not put a
wallpaper image in the profile (ADR-004). It never sets `allowHostPairing`, so the Mac that holds
the supervision identity can install the next profile.

### Trust boundary

Whoever can invoke the actions can install a profile. The supervision private key stays in this
process: it is an argument to `cfgutil` and is never written into the profile or a log line. Wi-Fi
passwords are written only into the profile file, mode `0600` under `dist/`, and into no summary.

zod parses the spec, the secrets file, and the environment once, at the boundary, and fails with the
issue rather than guessing. `cfgutil` is started with an argument array.

A later adapter that binds beyond loopback authenticates before `apply`. The iPad never connects to
FamDM. An adapter's response is a summary, so the profile XML and the passwords stay on disk.

## Domain model

The rules below are the ones the types alone do not state. The closed restriction list and its
titles are `RESTRICTIONS` in [src/spec.ts](src/spec.ts).

### Device spec

A device spec is one file under `fleet/`. `name` is the profile's display name. `id` is a lowercase
slug and becomes the payload identifier `com.famdm.<id>`. `ecid` is the device's ECID from
`cfgutil list`. Build does not need it. Apply refuses to run until it is set. One profile is
installed per device, under that stable identifier, with removal disallowed, and a later apply
replaces it wholesale (ADR-003).

### Restrictions

A key the spec omits is left out of the profile, so the device keeps Apple's default. A key the spec
sets is emitted, including an explicit false.

### Apps

`apps.mode: allowlist` emits `allowListedAppBundleIDs`. `denylist` emits `blockedAppBundleIDs`. An
allowlist must include `com.apple.Preferences`. When an allowlist is set, every bundle id on the
Home Screen, including an app inside a folder, must be on it. The two app-list keys are deprecated
in iPadOS 27 and still honored; what would move them off configuration profiles is recorded in
ADR-001.

`allowUIAppInstallation: false` removes the App Store from the Home Screen and leaves
`cfgutil install-app` working. `allowAppInstallation: false` also blocks that install. A spec that
sets it false and names an IPA is rejected.

`packages` names local IPA files for allowlisted bundle ids. The files are gitignored. Apply checks
that each file exists, installs the profile, then runs `cfgutil install-app` once per file.
`summarize` lists the paths and not the file bytes. FamDM does not download the files. The iPad's
Apple Account is the family account, and Configurator's own Account menu is signed in to that same
account while the Mac stays on the operator's (ADR-006).

`openStore` is the spec `famdm apply --store` installs. It sets `allowUIAppInstallation` to true,
adds `com.apple.AppStore` to an allowlist, and places that icon on the first Home Screen page when a
layout omits it and a denylist does not remove it. No other restriction changes. Apply does not
write the overlay back to `fleet/` and does not install the IPAs. Apple School Manager and Apple
Business Manager are not used (ADR-007).

### Home screen

When `homeScreen` is present, the profile carries one `com.apple.homescreenlayout` payload. `Pages`
is required. `Dock` is omitted when empty, which leaves the dock empty. An icon is an application,
named by bundle id, or a folder whose pages contain only applications. iPad does not define a slot
for a dock item past the sixth; the compiler still emits it.

### Wi-Fi

`forceWiFiPowerOn` and `forceWiFiToAllowedNetworksOnly` are independent keys. The second, set to
true, requires at least one network in the spec. Each network becomes a `com.apple.wifi.managed`
payload: `SSID_STR`, `EncryptionType` `WPA2`, and `Password`. The password is looked up from the
secrets file by SSID and is not part of the spec. A missing password fails the build, and the error
names the SSID only.

### Wallpaper

The spec may name `home` and `lock` image paths. The profile can set `allowWallpaperModification`.
It does not contain the image. Installing that image is ADR-004.

### Summary

`summarize` projects a spec to the fields an adapter may return: restriction titles and values,
apps, package paths, layout, SSIDs, wallpaper paths, and the ECID when one is set. The summary has
no passwords and no profile XML.

### Compiled profile

`compile` is a pure function of the spec, the secrets, and a version string. `PayloadDescription` is
`FamDM` plus that version. Each payload's UUID is a UUID v5 of `PAYLOAD_NAMESPACE` in
[src/profile.ts](src/profile.ts) and of that payload's own bytes with the UUID left out, so the same
inputs produce the same file.

## Configuration

### Configuration layers

Configuration is split by who owns a value and how often it changes, and **nothing is ever
configured in two places at once**, so there is never a question of which copy is in force. The
environment variables are tabled in [README.md](README.md#configuration).

- **Operational configuration** comes from the environment and is validated once, in `loadEnv`.
  `FAMDM_CFGUTIL` defaults to `/usr/local/bin/cfgutil`. `FAMDM_SUPERVISION_CERT` and
  `FAMDM_SUPERVISION_KEY` are the supervision identity; a blank value counts as unset, and apply is
  what requires them. `FAMDM_SECRETS` is only a path, defaulting to `secrets.yaml`. The passwords
  live in that file and nowhere else.
- **Domain defaults** are the YAML files under `fleet/`, validated by `specSchema`. That schema is
  also what a future JSON body would parse. `secrets.example.yaml` documents the secrets shape and
  holds no real password.
- **Runtime state** has no store. `dist/` is rebuilt on every build. The profile installed on the
  iPad is the device's copy, not a second source of truth.

### App version

A build is named `major.minor.patch`. The release line — `major.minor` — is set by hand in the
`VERSION` file at the repository root, and the patch counts the commits since that file last
changed. So `2.1.37` is the thirty-seventh commit of the `2.1` line, and editing `VERSION` to `2.2`
restarts the count at `2.2.0`. Nothing is written back into the tree to make this work, which is the
point: a version kept in a committed counter would be the same integer on two long-lived branches,
and would conflict on nearly every merge between them.

Merge commits are not counted. A merge moves work between branches rather than changing it, so
leaving them out is what makes a pre-release build and its release the same number for the same
code, and what keeps the number from depending on whether a branch was merged or fast-forwarded.

`VERSION` therefore holds the release line and nothing else — that is what lets "this file changed"
mean "the release line moved". No package manifest carries a second copy of the number, which would
go stale on the first commit.

A build that carries no git history — a container image, an unpacked archive — cannot count, so it
takes the version it was stamped with at build time (`APP_VERSION`), resolved once by the same
resolver. A pre-release branch's build appends `-beta`; an unstamped build without history reports
patch `0`.

`src/version.ts` resolves it: `appVersion(stamped)` returns a stamped `APP_VERSION` verbatim, and
otherwise reads `VERSION` and counts with git. Run as a script, `bun run src/version.ts` prints the
version, which is how a build step stamps one; the module uses Bun built-ins only, so that step
needs no install. The checkout must carry full history (`fetch-depth: 0` in CI), since a shallow
clone cannot count.

## Module map

| Path             | Owns                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------ |
| `src/errors.ts`  | `FamdmError`, the operator-facing failure                                            |
| `src/plist.ts`   | the XML property-list encoder                                                        |
| `src/spec.ts`    | the spec and secrets schemas, the restriction catalog, parse, serialize, `openStore` |
| `src/profile.ts` | `compile`, `summarize`, `cfgutilArguments`, and `installAppArguments`                |
| `src/actions.ts` | `build` and `apply`, over the ports a later adapter would also pass                  |
| `src/env.ts`     | `loadEnv`                                                                            |
| `src/cli.ts`     | the command-line adapter                                                             |
| `src/version.ts` | the release line and the commit-counted patch                                        |

## Testing strategy

The test suite runs everything without a browser, a network, or a live database. Two properties make
that possible.

**Every boundary is injectable.** Anything that reaches outside the process — a query runner, a
clock, a file path, a network client — is passed in rather than imported, so a test drives real code
with fake edges instead of mocking the module under test.

**Decisions are pure functions.** Code that eventually touches a screen, a socket, or a disk exports
the arithmetic separately from the effect, taking values and returning values, so a test can assert
what will happen without making it happen.

Tests must be deterministic: independent of host timezone, wall clock, and run order. Build instants
from local calendar fields so a schedule reads the same in any timezone; a test that must read the
clock asserts only the shape of what it reads.

Test names carry behavior narrative. They are executable documentation, and a well-named test often
replaces the comment that would have explained the same rule.

The docs guard runs with the suite: every `ARCHITECTURE.md#<anchor>` and `ADR-NNN` reference in the
tree must resolve, anchors must be unique, ADR numbers must be unique and gapless, every status must
come from the closed vocabulary, and no comment line may run past 100 columns where it could have
wrapped. Documentation that code points at cannot rot silently.

`bun test` runs the suite. The docs guard is `tests/docs-guard.ts`, registered by
`tests/docs.test.ts` with the directories it scans — add a source tree to that list in the same diff
that creates it. Tests build instants with `new Date(year, monthIndex, day, hours, minutes)`, which
reads its fields in the host's zone, so the same calendar fields name the same moment of the day
anywhere the suite runs.
