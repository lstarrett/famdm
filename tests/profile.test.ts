import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { FamdmError } from "../src/errors.ts";
import { cfgutilArguments, compile, installAppArguments, summarize } from "../src/profile.ts";
import { parseSpec, SETTINGS_BUNDLE_ID, type Secrets, type Spec } from "../src/spec.ts";

const version = "0.1.0";
const password = "super-secret-value";

function spec(extra = ""): Spec {
  return parseSpec(`
name: Family iPad
id: family-ipad
restrictions:
  allowAppInstallation: false
apps:
  mode: allowlist
  ids:
    - ${SETTINGS_BUNDLE_ID}
${extra}
`);
}

describe("compile", () => {
  test("emits the same bytes for the same inputs", () => {
    const device = spec();
    expect(compile(device, undefined, version)).toBe(compile(device, undefined, version));
  });

  test("the starter hides the App Store icon and does not block Configurator installs", () => {
    const text = readFileSync(new URL("../fleet/family-ipad.yaml", import.meta.url), "utf8");
    const xml = compile(parseSpec(text), undefined, version);
    expect(xml).toMatch(/<key>allowUIAppInstallation<\/key>\n\s*<false\/>/);
    expect(xml).not.toContain("allowAppInstallation");
  });

  test("names the profile, locks removal, and stamps the version", () => {
    const xml = compile(spec(), undefined, version);
    expect(xml).toContain("<string>com.famdm.family-ipad</string>");
    expect(xml).toMatch(/<key>PayloadRemovalDisallowed<\/key>\n\s*<true\/>/);
    expect(xml).toContain("<string>FamDM 0.1.0</string>");
    expect(xml).toMatch(/<key>allowAppInstallation<\/key>\n\s*<false\/>/);
    expect(xml).not.toContain("allowAppRemoval");
    expect(xml).toContain(SETTINGS_BUNDLE_ID);
    expect(xml).toContain("allowListedAppBundleIDs");
  });

  test("a denylist emits blockedAppBundleIDs", () => {
    const device = parseSpec(`
name: Family iPad
id: family-ipad
apps:
  mode: denylist
  ids:
    - com.apple.mobilesafari
`);
    const xml = compile(device, undefined, version);
    expect(xml).toContain("blockedAppBundleIDs");
    expect(xml).not.toContain("allowListedAppBundleIDs");
  });

  test("omits an empty dock and emits a folder of applications", () => {
    const device = spec(`
homeScreen:
  pages:
    - - type: folder
        name: "Tools & notes"
        pages:
          - - type: application
              bundleId: ${SETTINGS_BUNDLE_ID}
`);
    const xml = compile(device, undefined, version);
    expect(xml).toContain("com.apple.homescreenlayout");
    expect(xml).toContain("<string>Folder</string>");
    expect(xml).toContain("Tools &amp; notes");
    expect(xml).not.toContain("<key>Dock</key>");
  });

  test("emits a dock when one is set", () => {
    const device = spec(`
homeScreen:
  dock:
    - type: application
      bundleId: ${SETTINGS_BUNDLE_ID}
  pages:
    - - type: application
        bundleId: ${SETTINGS_BUNDLE_ID}
`);
    expect(compile(device, undefined, version)).toContain("<key>Dock</key>");
  });

  test("puts the Wi-Fi password in the profile and not in the summary", () => {
    const device = spec(`
wifi:
  - ssid: Home Wi-Fi
`);
    const secrets: Secrets = { wifi: [{ ssid: "Home Wi-Fi", password }] };
    const xml = compile(device, secrets, version);
    expect(xml).toContain("com.apple.wifi.managed");
    expect(xml).toContain("<string>WPA2</string>");
    expect(xml).toContain(password);
    expect(xml).toContain("com.famdm.family-ipad.wifi.home-wi-fi");
    expect(JSON.stringify(summarize(device))).not.toContain(password);
    expect(summarize(device).wifi).toEqual([{ ssid: "Home Wi-Fi" }]);
  });

  test("a missing password names the SSID and not some other network's password", () => {
    const device = spec(`
wifi:
  - ssid: Home
  - ssid: Guest
`);
    const secrets: Secrets = { wifi: [{ ssid: "Home", password }] };
    expect(() => compile(device, secrets, version)).toThrow(FamdmError);
    try {
      compile(device, secrets, version);
    } catch (error) {
      expect(error).toBeInstanceOf(FamdmError);
      expect((error as FamdmError).code).toBe("wifi-password-missing");
      expect((error as FamdmError).message).toContain("Guest");
      expect((error as FamdmError).message).not.toContain(password);
    }
  });

  test("the network lock with no networks fails before any password is read", () => {
    const device = parseSpec(`
name: Family iPad
id: family-ipad
restrictions:
  forceWiFiToAllowedNetworksOnly: true
apps:
  mode: allowlist
  ids:
    - ${SETTINGS_BUNDLE_ID}
`);
    const secrets: Secrets = { wifi: [{ ssid: "Home", password }] };
    expect(() => compile(device, secrets, version)).toThrow(/at least one Wi-Fi network/);
    try {
      compile(device, secrets, version);
    } catch (error) {
      expect((error as FamdmError).message).not.toContain(password);
    }
  });

  test("wallpaper paths stay out of the profile", () => {
    const device = spec(`
wallpaper:
  home: fleet/home.png
`);
    const xml = compile(device, undefined, version);
    expect(xml).not.toContain("com.apple.wallpaper");
    expect(xml).not.toContain("fleet/home.png");
    expect(summarize(device).wallpaper).toEqual({ home: "fleet/home.png" });
  });
});

describe("installAppArguments", () => {
  test("installs one IPA for one ECID with the supervision identity", () => {
    expect(
      installAppArguments(
        { cfgutil: "/usr/local/bin/cfgutil", supervisionCert: "id.crt", supervisionKey: "id.key" },
        "0xABC",
        "apps/game.ipa",
      ),
    ).toEqual([
      "/usr/local/bin/cfgutil",
      "--format",
      "plist",
      "-C",
      "id.crt",
      "-K",
      "id.key",
      "-e",
      "0xABC",
      "install-app",
      "apps/game.ipa",
    ]);
  });
});

describe("cfgutilArguments", () => {
  test("installs one profile for one ECID with the supervision identity", () => {
    expect(
      cfgutilArguments(
        { cfgutil: "/usr/local/bin/cfgutil", supervisionCert: "id.crt", supervisionKey: "id.key" },
        "0xABC",
        "dist/family-ipad.mobileconfig",
      ),
    ).toEqual([
      "/usr/local/bin/cfgutil",
      "--format",
      "plist",
      "-C",
      "id.crt",
      "-K",
      "id.key",
      "-e",
      "0xABC",
      "install-profile",
      "dist/family-ipad.mobileconfig",
    ]);
  });
});
