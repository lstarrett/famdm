import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ZodError } from "zod";
import {
  parseSecrets,
  parseSpec,
  SETTINGS_BUNDLE_ID,
  serializeSpec,
  specSchema,
} from "../src/spec.ts";

const rich = `
name: Family iPad
id: family-ipad
ecid: "0x1A"
restrictions:
  allowAppInstallation: false
  forceWiFiPowerOn: true
apps:
  mode: allowlist
  ids:
    - ${SETTINGS_BUNDLE_ID}
    - com.apple.mobilesafari
homeScreen:
  dock:
    - type: application
      bundleId: ${SETTINGS_BUNDLE_ID}
  pages:
    - - type: folder
        name: Web
        pages:
          - - type: application
              bundleId: com.apple.mobilesafari
wifi:
  - ssid: Home
wallpaper:
  home: fleet/home.png
  lock: fleet/lock.png
`;

describe("parseSpec", () => {
  test("reads the starter fleet file", () => {
    const text = readFileSync(new URL("../fleet/family-ipad.yaml", import.meta.url), "utf8");
    const spec = parseSpec(text);
    expect(spec.id).toBe("family-ipad");
    expect(spec.ecid).toBeUndefined();
    expect(spec.apps?.ids).toEqual([SETTINGS_BUNDLE_ID]);
    expect(spec.restrictions?.forceWiFiToAllowedNetworksOnly).toBe(false);
  });

  test("round-trips a spec through YAML without dropping fields", () => {
    const spec = parseSpec(rich);
    expect(parseSpec(serializeSpec(spec))).toEqual(spec);
  });

  test("parses the same object from JSON through the schema", () => {
    const spec = parseSpec(rich);
    expect(specSchema.parse(JSON.parse(JSON.stringify(spec)))).toEqual(spec);
  });

  test("rejects an unknown restriction", () => {
    const text = `
name: Family iPad
id: family-ipad
restrictions:
  allowHostPairing: false
`;
    expect(() => parseSpec(text)).toThrow(ZodError);
  });

  test("an allowlist must include Settings", () => {
    expect(() =>
      parseSpec(`
name: Family iPad
id: family-ipad
apps:
  mode: allowlist
  ids:
    - com.apple.mobilesafari
`),
    ).toThrow(/com\.apple\.Preferences/);
  });

  test("a denylist may omit Settings", () => {
    const spec = parseSpec(`
name: Family iPad
id: family-ipad
apps:
  mode: denylist
  ids:
    - com.apple.mobilesafari
`);
    expect(spec.apps?.mode).toBe("denylist");
  });

  test("a Home Screen app must be on the allowlist, including inside a folder", () => {
    expect(() =>
      parseSpec(`
name: Family iPad
id: family-ipad
apps:
  mode: allowlist
  ids:
    - ${SETTINGS_BUNDLE_ID}
homeScreen:
  pages:
    - - type: folder
        name: Extra
        pages:
          - - type: application
              bundleId: com.example.extra
`),
    ).toThrow(/com\.example\.extra/);
  });

  test("wallpaper with no path is rejected", () => {
    expect(() =>
      parseSpec(`
name: Family iPad
id: family-ipad
wallpaper: {}
`),
    ).toThrow(/wallpaper needs/);
  });
});

describe("parseSecrets", () => {
  test("reads the example shape", () => {
    const text = readFileSync(new URL("../secrets.example.yaml", import.meta.url), "utf8");
    expect(parseSecrets(text).wifi[0]).toEqual({ ssid: "Example", password: "replace-me" });
  });
});
