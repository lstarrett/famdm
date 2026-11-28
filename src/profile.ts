import { createHash } from "node:crypto";
import { FamdmError } from "./errors.ts";
import { arr, bool, dict, encodePlist, int, type PlistValue, str } from "./plist.ts";
import {
  type HomeIcon,
  RESTRICTIONS,
  type RestrictionKey,
  type Secrets,
  type Spec,
} from "./spec.ts";

/** UUID v5 namespace for profile payloads. See ARCHITECTURE.md#compiled-profile. */
const PAYLOAD_NAMESPACE = "8c1a4e2b-5d7f-4a9c-9e3b-1f6d0a2c4b80";

export type Summary = {
  name: string;
  id: string;
  identifier: string;
  ecid?: string;
  restrictions: { key: RestrictionKey; title: string; value: boolean }[];
  apps?: { mode: "allowlist" | "denylist"; ids: string[] };
  packages?: { bundleId: string; ipa: string }[];
  homeScreen?: Spec["homeScreen"];
  wifi: { ssid: string }[];
  wallpaper?: { home?: string; lock?: string };
};

/** Public view of a spec: no Wi-Fi passwords and no profile XML. */
export function summarize(spec: Spec): Summary {
  const summary: Summary = {
    name: spec.name,
    id: spec.id,
    identifier: `com.famdm.${spec.id}`,
    restrictions: RESTRICTIONS.flatMap(({ key, title }) => {
      const value = spec.restrictions?.[key];
      return value === undefined ? [] : [{ key, title, value }];
    }),
    wifi: (spec.wifi ?? []).map(({ ssid }) => ({ ssid })),
  };
  if (spec.ecid !== undefined) summary.ecid = spec.ecid;
  if (spec.apps) summary.apps = { mode: spec.apps.mode, ids: [...spec.apps.ids] };
  if (spec.packages) summary.packages = spec.packages.map((pkg) => ({ ...pkg }));
  if (spec.homeScreen) summary.homeScreen = structuredClone(spec.homeScreen);
  if (spec.wallpaper) {
    summary.wallpaper = {};
    if (spec.wallpaper.home !== undefined) summary.wallpaper.home = spec.wallpaper.home;
    if (spec.wallpaper.lock !== undefined) summary.wallpaper.lock = spec.wallpaper.lock;
  }
  return summary;
}

/** Profile XML for a spec. Wallpaper paths are recorded on the spec and not emitted (ADR-004). */
export function compile(spec: Spec, secrets: Secrets | undefined, version: string): string {
  const content = [
    restrictionsPayload(spec),
    homeScreenPayload(spec),
    ...wifiPayloads(spec, secrets),
  ].filter((payload): payload is PlistValue => payload !== undefined);
  return encodePlist(
    withUuid([
      ["PayloadContent", arr(content)],
      ["PayloadDisplayName", str(spec.name)],
      ["PayloadIdentifier", str(`com.famdm.${spec.id}`)],
      // A supervised device keeps this profile until cfgutil removes it. See ADR-003.
      ["PayloadRemovalDisallowed", bool(true)],
      ["PayloadType", str("Configuration")],
      ["PayloadVersion", int(1)],
      ["PayloadDescription", str(`FamDM ${version}`)],
    ]),
  );
}

type CfgutilIdentity = { cfgutil: string; supervisionCert: string; supervisionKey: string };

function cfgutilPrefix(env: CfgutilIdentity, ecid: string): string[] {
  return [
    env.cfgutil,
    "--format",
    "plist",
    "-C",
    env.supervisionCert,
    "-K",
    env.supervisionKey,
    "-e",
    ecid,
  ];
}

export function cfgutilArguments(
  env: CfgutilIdentity,
  ecid: string,
  profilePath: string,
): string[] {
  return [...cfgutilPrefix(env, ecid), "install-profile", profilePath];
}

export function installAppArguments(env: CfgutilIdentity, ecid: string, ipaPath: string): string[] {
  return [...cfgutilPrefix(env, ecid), "install-app", ipaPath];
}

function payloadHead(
  displayName: string,
  identifier: string,
  type: string,
): Array<[string, PlistValue]> {
  return [
    ["PayloadDisplayName", str(displayName)],
    ["PayloadIdentifier", str(identifier)],
    ["PayloadType", str(type)],
    ["PayloadVersion", int(1)],
  ];
}

function withUuid(entries: Array<[string, PlistValue]>): PlistValue {
  const id = payloadUuid(encodePlist(dict(entries)));
  return dict([...entries, ["PayloadUUID", str(id)]]);
}

function restrictionsPayload(spec: Spec): PlistValue | undefined {
  const entries = payloadHead(
    "Restrictions",
    `com.famdm.${spec.id}.restrictions`,
    "com.apple.applicationaccess",
  );
  // allowHostPairing stays unset so this Mac can still install the next profile. See ADR-001.
  for (const { key } of RESTRICTIONS) {
    const value = spec.restrictions?.[key];
    if (value !== undefined) entries.push([key, bool(value)]);
  }
  if (spec.apps?.mode === "allowlist") {
    entries.push(["allowListedAppBundleIDs", arr(spec.apps.ids.map(str))]);
  } else if (spec.apps?.mode === "denylist") {
    entries.push(["blockedAppBundleIDs", arr(spec.apps.ids.map(str))]);
  }
  if (entries.length === 4) return undefined;
  return withUuid(entries);
}

function homeScreenPayload(spec: Spec): PlistValue | undefined {
  const screen = spec.homeScreen;
  if (!screen) return undefined;
  const entries = payloadHead(
    "Home Screen",
    `com.famdm.${spec.id}.homescreen`,
    "com.apple.homescreenlayout",
  );
  const dock = screen.dock ?? [];
  // Items past the sixth are left where iPad puts them. See ARCHITECTURE.md#home-screen.
  if (dock.length > 0) entries.push(["Dock", arr(dock.map(iconToPlist))]);
  entries.push(["Pages", arr(screen.pages.map((page) => arr(page.map(iconToPlist))))]);
  return withUuid(entries);
}

function iconToPlist(icon: HomeIcon): PlistValue {
  if (icon.type === "application") {
    return dict([
      ["Type", str("Application")],
      ["BundleID", str(icon.bundleId)],
    ]);
  }
  return dict([
    ["Type", str("Folder")],
    ["DisplayName", str(icon.name)],
    ["Pages", arr(icon.pages.map((page) => arr(page.map(iconToPlist))))],
  ]);
}

function wifiPayloads(spec: Spec, secrets: Secrets | undefined): PlistValue[] {
  const networks = spec.wifi ?? [];
  if (spec.restrictions?.forceWiFiToAllowedNetworksOnly === true && networks.length === 0) {
    throw new FamdmError(
      "wifi-network-required",
      "forceWiFiToAllowedNetworksOnly needs at least one Wi-Fi network, with its password in the secrets file",
    );
  }
  const seen = new Set<string>();
  return networks.map((network) => {
    const slug = ssidSlug(network.ssid);
    if (seen.has(slug)) {
      throw new FamdmError(
        "wifi-ssid-duplicate",
        `Two Wi-Fi networks share the profile id ${slug}`,
      );
    }
    seen.add(slug);
    const password = secrets?.wifi.find((entry) => entry.ssid === network.ssid)?.password;
    if (password === undefined) {
      throw new FamdmError(
        "wifi-password-missing",
        `No Wi-Fi password for ${JSON.stringify(network.ssid)} in the secrets file`,
      );
    }
    return withUuid([
      ...payloadHead(
        `Wi-Fi ${network.ssid}`,
        `com.famdm.${spec.id}.wifi.${slug}`,
        "com.apple.wifi.managed",
      ),
      ["SSID_STR", str(network.ssid)],
      ["EncryptionType", str("WPA2")],
      ["Password", str(password)],
    ]);
  });
}

function ssidSlug(ssid: string): string {
  const slug = ssid
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (slug === "") {
    throw new FamdmError(
      "wifi-ssid-invalid",
      `Wi-Fi SSID ${JSON.stringify(ssid)} has no letters or digits`,
    );
  }
  return slug;
}

function payloadUuid(name: string): string {
  const hash = createHash("sha1").update(namespaceBytes(PAYLOAD_NAMESPACE)).update(name).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes.readUInt8(6) & 0x0f) | 0x50;
  bytes[8] = (bytes.readUInt8(8) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function namespaceBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replaceAll("-", ""), "hex");
}
