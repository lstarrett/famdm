# Architecture decision record

Foundational decisions — the ones significant to the core design that had a real alternative or a
meaningful trade-off, and whose change path the commit that made them leaves genuinely unclear.

This is not a changelog. The git history is the changelog. A change with no fork in the road belongs
in a commit message and nowhere else. What belongs here is the reasoning a later reader cannot
reconstruct from the diff: why this and not that, and what would change our minds.

**Not everything unobvious earns an entry.** A duplication kept on purpose, a fail-fast rule broken
deliberately, a magic number in two files — each is a constraint at a line, and a one-line remark
beside the code is what stops the wrong edit. Filing it here instead puts the warning where the
mistaken edit will not be. A renamed helper, a new feature, a bug fixed the only way it could be
fixed — none of these belong in either place.

Before undoing something that looks wrong, read what sits beside it, then read this file.

## How this file works

**Status** comes from a closed set, checked by the docs guard:

| Status                  | Means                                                                        |
| ----------------------- | ---------------------------------------------------------------------------- |
| `Accepted`              | decided and in effect                                                        |
| `Active workaround`     | in effect, with a `Resolves when` condition. Something we want to stop doing |
| `Backlog`               | decided we want it; not built                                                |
| `Superseded by ADR-NNN` | kept for the trail                                                           |
| `Won't do`              | considered and declined                                                      |

**Numbers are permanent** and never reused, so an `ADR-NNN` in a commit message, a plan, or a code
comment always means one thing. New entries append, starting from 001; nothing renumbers. A reversal
is a new entry that supersedes the old one, and the old one's status becomes `Superseded by ADR-NNN`
rather than being edited into agreement.

**Each entry** is a `## ADR-NNN: <the decision, stated as a sentence>` heading followed by these
fields, each a bullet with a bold label: `Status`, `Context`, `Decision`, `Alternatives`, `Why`, and
— for anything temporary — `Resolves when`. `Alternatives` may read "none seriously considered".
That is itself worth recording, and an honest entry beats a fabricated fork.

**Retirement.** When a decision has fully settled and its reasoning has been folded into
[ARCHITECTURE.md](ARCHITECTURE.md), the body may be deleted and the heading kept as a one-line
tombstone, marked `retired` and naming the section it was folded into. That keeps the file readable
without breaking a citation made months earlier, which is why the guard resolves a tombstone as a
valid target.

## ADR-001: Configuration profiles are installed with cfgutil

- **Status:** Accepted
- **Context:** The restrictions, the app allowlist, and the Home Screen layout that FamDM writes
  apply on a supervised iPad. The Mac that holds the supervision identity is present when a change
  is installed. The app-list keys are deprecated in iPadOS 27 and still honored; the declarative
  replacement requires MDM and Automated Device Enrollment.
- **Decision:** FamDM writes one unsigned configuration profile and installs it with `cfgutil`,
  using the supervision identity exported from Apple Configurator. It does not enroll the device in
  MDM. Supervising a device, which erases one that is not already supervised, stays a manual
  Configurator step.
- **Alternatives:** A local MDM server, which could push while the laptop is asleep. A profile the
  person installs by opening a link and tapping through.
- **Why:** `cfgutil` installs over the cable the operator already uses, and the iPad does not need
  to reach a service afterward. Apple removing the profile keys this compiler emits, or a need to
  update a device that is not cabled to this Mac, is what would reopen the choice.

## ADR-002: Fleet desired state is committed YAML, and Wi-Fi passwords are not

- **Status:** Accepted
- **Context:** This repository is the system of record for the family's devices, and the spec is
  hand-edited. A Wi-Fi payload has to carry the network password, which is not something to commit.
- **Decision:** Desired state is YAML under `fleet/`, validated by `specSchema`. Passwords live only
  in a gitignored secrets file, at the path `FAMDM_SECRETS` names. `serializeSpec` writes a spec
  back out from the object, and it does not keep YAML comments, so a comment is a hint and the
  schema holds the rule.
- **Alternatives:** JSON, which needs no parser and keeps no comments either. Specs kept outside the
  repository, with this repo holding only the tool.
- **Why:** YAML is the form a person edits, and the schema is the form a future JSON request would
  share. The passwords are operational material, not desired state.

## ADR-003: One profile per device, removal disallowed, replaced wholesale

- **Status:** Accepted
- **Context:** A later edit has to land on the same iPad as an update of the previous profile, and
  the person using the iPad must not be able to delete it.
- **Decision:** Each device has one profile. `PayloadIdentifier` is `com.famdm.<id>` and stays put
  for the life of that spec. `PayloadRemovalDisallowed` is always true. Apply installs that profile
  again, and iPadOS replaces the one with the same identifier.
- **Alternatives:** Several smaller profiles, updated independently. A profile the user can remove.
- **Why:** One identifier is what makes the next install a replacement. Removal disallowed is what
  keeps it on a supervised device. The supervising Mac removes it with `cfgutil` when that is
  actually what is wanted.

## ADR-004: The wallpaper image is not installed yet

- **Status:** Backlog
- **Context:** The spec can name home and lock images, and the profile can set
  `allowWallpaperModification`. Apple's current profile list has no wallpaper payload. The
  documented way to set the image is the MDM Settings command.
- **Decision:** FamDM records the paths and does not emit an image payload.
- **Alternatives:** A legacy payload Apple no longer documents, emitted in the hope that a
  supervised iPad still honors it.
- **Why:** A payload the schema does not document would be a guess, and a wrong guess is a profile
  that looks successful and changes nothing.
- **Resolves when:** A supervised iPad accepts a profile payload that sets the wallpaper, or FamDM
  takes on an MDM Settings command.

## ADR-005: The CLI is one adapter over shared actions

- **Status:** Accepted
- **Context:** A later local web UI, or a small REST API, would let a non-technical person inspect
  and apply a device spec. That surface does not exist yet, and the compiler should not have to be
  rewritten when it does.
- **Decision:** `build` and `apply` are functions of a validated spec. The command line is one
  adapter: it parses arguments and prints a summary. A web UI or REST API would be another adapter
  in the same process, calling the same functions, validating JSON with `specSchema`, and returning
  summaries. It binds to loopback unless it authenticates first. The iPad never connects to it. This
  pass adds no socket and no routes.
- **Alternatives:** Build that HTTP surface now. Fold request handling into the command line.
- **Why:** The actions are the part both adapters share, and the summary is the part an adapter may
  show without handing out the profile XML or a Wi-Fi password. An action that only one adapter
  could perform is what would mean the boundary had failed.

## ADR-006: The iPad uses the family Apple Account, and Configurator installs stay available

- **Status:** Accepted
- **Context:** The iPad is signed in to a family Apple Account. The operator's personal account
  stays on the Mac and is not signed in on the iPad. Apple Configurator has its own Account sign-in,
  separate from the Mac's, so Configurator can use the family account while System Settings stays on
  the personal one. An app installed that way launches only for the account that purchased it.
  Family Sharing does not retarget a Configurator install onto a different account.
  `allowAppInstallation` set to false hides the App Store and also blocks `cfgutil install-app`. The
  documented override is an MDM install command.
- **Decision:** The on-device lock is `allowUIAppInstallation`. Apps the family account purchased
  are local IPAs, installed with `cfgutil install-app` after the profile. Apps purchased by another
  family member are downloaded by the family account during `famdm apply --store`, which turns that
  one restriction on, adds the App Store to an allowlist, and places the icon on a Home Screen that
  omitted it. A later apply restores the committed spec. The overlay is not written back to
  `fleet/`.
- **Alternatives:** Sign the iPad in to the purchaser's personal account. Remove the whole profile
  whenever a new app is needed.
- **Why:** The family account is already the iPad's account, and Configurator can use it without
  changing the Mac's sign-in. A need for the iPad to have no Apple Account at all is what would
  change this.

## ADR-007: This family does not use Apple School Manager or Apple Business Manager

- **Status:** Won't do
- **Context:** An iPad with no Apple Account gets its apps by device assignment. Apple School
  Manager does that for a K–12 or higher-education organization, verified through a second contact,
  and Apple has told homeschool households they do not qualify. Apple Business Manager does it for a
  verified business: a D-U-N-S number, a business email, licenses bought again in Apps and Books,
  and either a device-management service or Configurator signed in with a Managed Apple Account. A
  personally owned iPad added through Configurator can be released from the organization for 30
  days.
- **Decision:** FamDM does not enroll this family in either program. The iPad stays on the family
  Apple Account (ADR-006).
- **Alternatives:** Stand up Apple Business Manager and buy the licenses again. Enroll as a school,
  which Apple will not verify for a household.
- **Why:** School Manager is not available to this family, and Business Manager is the wrong amount
  of organization for one iPad. It would reopen if the family later has an organization Apple will
  verify and the iPad must not be signed in to any Apple Account.
