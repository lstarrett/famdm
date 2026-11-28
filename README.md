# FamDM

FamDM composes an Apple configuration profile from a declarative spec and installs it with cfgutil
onto a supervised family iPad. It is for the person who administers those devices from a Mac.

The spec is YAML under `fleet/`, validated with zod. The compiler is TypeScript, run on Bun, and it
writes a `.mobileconfig`. cfgutil, from Apple Configurator, installs that file on the iPad.

## Where things are

| Document                           | Covers                                                               |
| ---------------------------------- | -------------------------------------------------------------------- |
| This file                          | installing, running, testing, deploying, and using the system        |
| [ARCHITECTURE.md](ARCHITECTURE.md) | how it works and why it is shaped that way                           |
| [ADR.md](ADR.md)                   | foundational decisions, their alternatives, and the ideas open       |
| [AGENTS.md](AGENTS.md)             | how agents (and the people alongside them) work in the repo          |
| `VERSION`                          | the release line, `major.minor` ([how](ARCHITECTURE.md#app-version)) |

| Path     | Holds                                                               |
| -------- | ------------------------------------------------------------------- |
| `src/`   | the compiler, the actions, and the command-line adapter             |
| `fleet/` | one YAML spec per device                                            |
| `tests/` | the suite                                                           |
| `dist/`  | generated profiles, gitignored; a profile may hold a Wi-Fi password |

## Quick start

Requires [Bun](https://bun.sh), git, and Apple Configurator with its automation tools installed.
`cfgutil` is expected at `/usr/local/bin/cfgutil`; set `FAMDM_CFGUTIL` when it lives somewhere else.

```sh
bun install
bun test
bun run famdm -- build fleet/family-ipad.yaml
bun run src/version.ts # prints this build's version
```

`fleet/family-ipad.yaml` is a valid starter, not a finished iPad. Its allowlist is only Settings, so
add the real bundle ids and the Home Screen layout before the first apply. Applied as it stands, the
profile hides every other app.

## Configuration

Homes for each kind of value are
[ARCHITECTURE.md#configuration-layers](ARCHITECTURE.md#configuration-layers).

| Name                     | Default                  | Controls                                                              |
| ------------------------ | ------------------------ | --------------------------------------------------------------------- |
| `FAMDM_CFGUTIL`          | `/usr/local/bin/cfgutil` | path of the cfgutil binary                                            |
| `FAMDM_SUPERVISION_CERT` | unset                    | DER supervision certificate; apply requires it                        |
| `FAMDM_SUPERVISION_KEY`  | unset                    | DER supervision private key; apply requires it                        |
| `FAMDM_SECRETS`          | `secrets.yaml`           | path of the Wi-Fi password file; the passwords live only in that file |

Copy `.env.example` to `.env` to set them. Bun loads `.env` on its own. A blank certificate or key
counts as unset. `secrets.example.yaml` shows the password file's shape; the real `secrets.yaml` is
gitignored.

## Scripts

| Command                                         | Does                                                |
| ----------------------------------------------- | --------------------------------------------------- |
| `bun test`                                      | the test suite, including the docs guard            |
| `bun run typecheck`                             | `tsc --noEmit` over the whole tree                  |
| `bun run lint`                                  | biome over code, Prettier over markdown — no writes |
| `bun run lint:fix`                              | the same, applying every fix it can                 |
| `bun run src/version.ts`                        | prints this build's version                         |
| `bun run famdm -- build fleet/family-ipad.yaml` | compiles that spec to `dist/`                       |
| `bun run famdm -- apply fleet/family-ipad.yaml` | compiles it and installs it with cfgutil            |

`build` takes `-o <path>` when the output should not be `dist/<id>.mobileconfig`. `apply` takes
`--store`, which installs one profile that shows the App Store and installs no IPA.

## One-time device setup

Supervise the iPad in Apple Configurator. That erases a device that is not already supervised.
Export the supervision identity as unencrypted DER, and set `FAMDM_SUPERVISION_CERT` and
`FAMDM_SUPERVISION_KEY` to those two files, kept outside this repository. Run `cfgutil list`, and
copy the device's ECID into `ecid` on its fleet file.

The iPad stays signed in to the family Apple Account. This Mac stays signed in to the operator's own
Apple Account. In Apple Configurator, choose Account > Sign In and sign in to the family account
there. That session is Configurator's, and it does not sign the Mac out of iCloud. The operator's
personal account is not signed in on the iPad. Confirm Configurator's Account menu shows the family
account while System Settings still shows the personal one. The sign-in asks for the family
account's verification code.

An app the family account purchased is added in Apple Configurator while that account is signed in,
kept as an `.ipa`, and named under `packages` with its bundle id on the allowlist. `famdm apply`
installs the profile and then each IPA. `allowUIAppInstallation: false` keeps the App Store off the
Home Screen, and Configurator installs still work. Do not set `allowAppInstallation` to false while
a package is named. That key blocks those installs, and the spec is rejected.

An app purchased by another family member is downloaded by the family account on the iPad, through
Family Sharing. `famdm apply --store` shows the App Store for that install. It turns
`allowUIAppInstallation` on, adds the App Store to an allowlist, and places the icon on the first
Home Screen page when the layout omitted it. No other restriction changes, no IPA is installed, and
the fleet file is not rewritten. After the download, `famdm apply` puts the committed profile back.

## Deployment

This version is the command the operator runs on this Mac, and it does not listen. A build's version
comes from the resolver in [ARCHITECTURE.md#app-version](ARCHITECTURE.md#app-version).
`bun run src/version.ts` prints it, and the profile's `PayloadDescription` is stamped with the same
value.
