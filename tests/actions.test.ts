import { describe, expect, test } from "bun:test";
import { apply, build, type Ports } from "../src/actions.ts";
import { loadEnv, type OperatorEnv } from "../src/env.ts";
import { FamdmError } from "../src/errors.ts";
import {
  APP_STORE_BUNDLE_ID,
  parseSpec,
  SETTINGS_BUNDLE_ID,
  type Secrets,
  type Spec,
} from "../src/spec.ts";

const password = "super-secret-value";

function device(ecid?: string): Spec {
  return parseSpec(`
name: Family iPad
id: family-ipad
${ecid === undefined ? "" : `ecid: "${ecid}"`}
apps:
  mode: allowlist
  ids:
    - ${SETTINGS_BUNDLE_ID}
wifi:
  - ssid: Home
`);
}

function env(overrides: Partial<OperatorEnv> = {}): OperatorEnv {
  return {
    cfgutil: "/usr/local/bin/cfgutil",
    supervisionCert: "id.crt",
    supervisionKey: "id.key",
    secretsPath: "secrets.yaml",
    ...overrides,
  };
}

function ports(missing: string[] = []): Ports & {
  written: { path: string; data: string; mode: number }[];
  ran: string[][];
} {
  const written: { path: string; data: string; mode: number }[] = [];
  const ran: string[][] = [];
  return {
    written,
    ran,
    readText: () => {
      throw new Error("readText is not used by build or apply");
    },
    writeFile: (path, data, mode) => {
      written.push({ path, data, mode });
    },
    exists: (path) => !missing.includes(path),
    run: (argv) => {
      ran.push(argv);
      return Promise.resolve({ stdout: "ok", stderr: "", code: 0 });
    },
  };
}

function packaged(ipa = "apps/game.ipa"): Spec {
  return parseSpec(`
name: Family iPad
id: family-ipad
ecid: "0xABC"
restrictions:
  allowUIAppInstallation: false
apps:
  mode: allowlist
  ids:
    - ${SETTINGS_BUNDLE_ID}
    - com.example.game
    - com.example.other
packages:
  - bundleId: com.example.game
    ipa: ${ipa}
  - bundleId: com.example.other
    ipa: apps/other.ipa
homeScreen:
  pages:
    - - type: application
        bundleId: ${SETTINGS_BUNDLE_ID}
`);
}

const secrets: Secrets = { wifi: [{ ssid: "Home", password }] };

describe("build", () => {
  test("writes the profile at mode 0600 and returns a summary without the password or the XML", () => {
    const edge = ports();
    const result = build({
      spec: device(),
      secrets,
      env: env(),
      version: "0.1.0",
      outputPath: "dist/family-ipad.mobileconfig",
      ports: edge,
    });
    return result.then((built) => {
      expect(edge.written).toHaveLength(1);
      expect(edge.written[0]?.mode).toBe(0o600);
      expect(edge.written[0]?.data).toContain(password);
      expect(JSON.stringify(built)).not.toContain(password);
      expect(JSON.stringify(built)).not.toContain("<?xml");
      expect(built.outputPath).toBe("dist/family-ipad.mobileconfig");
      expect(built.summary.identifier).toBe("com.famdm.family-ipad");
    });
  });
});

describe("apply", () => {
  test("installs the written profile with cfgutil", async () => {
    const edge = ports();
    await apply({
      spec: device("0xABC"),
      secrets,
      env: env(),
      version: "0.1.0",
      outputPath: "dist/family-ipad.mobileconfig",
      ports: edge,
    });
    expect(edge.ran).toEqual([
      [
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
      ],
    ]);
  });

  test("refuses a spec with no ecid before writing or running", async () => {
    const edge = ports();
    await expect(
      apply({
        spec: device(),
        secrets,
        env: env(),
        version: "0.1.0",
        outputPath: "dist/family-ipad.mobileconfig",
        ports: edge,
      }),
    ).rejects.toMatchObject({ code: "ecid-required" });
    expect(edge.written).toHaveLength(0);
    expect(edge.ran).toHaveLength(0);
  });

  test("installs the profile and then one IPA per package", async () => {
    const edge = ports();
    const spec = packaged();
    const applied = await apply({
      spec,
      secrets,
      env: env(),
      version: "0.1.0",
      outputPath: "dist/family-ipad.mobileconfig",
      ports: edge,
    });
    expect(edge.ran.map((argv) => argv.at(-2))).toEqual([
      "install-profile",
      "install-app",
      "install-app",
    ]);
    expect(edge.ran[1]?.at(-1)).toBe("apps/game.ipa");
    expect(edge.ran[2]?.at(-1)).toBe("apps/other.ipa");
    expect(applied.summary.packages).toEqual(spec.packages);
    expect(JSON.stringify(applied)).not.toContain("<?xml");
  });

  test("a missing IPA fails before cfgutil runs", async () => {
    const edge = ports(["apps/game.ipa"]);
    await expect(
      apply({
        spec: packaged(),
        secrets,
        env: env(),
        version: "0.1.0",
        outputPath: "dist/family-ipad.mobileconfig",
        ports: edge,
      }),
    ).rejects.toMatchObject({ code: "ipa-missing" });
    expect(edge.written).toHaveLength(0);
    expect(edge.ran).toHaveLength(0);
  });

  test("apply --store shows the App Store, installs no IPA, and does not read the fleet file", async () => {
    const edge = ports(["apps/game.ipa"]);
    const spec = packaged();
    const applied = await apply({
      spec,
      secrets,
      env: env(),
      store: true,
      version: "0.1.0",
      outputPath: "dist/family-ipad.mobileconfig",
      ports: edge,
    });
    expect(edge.written.map((file) => file.path)).toEqual(["dist/family-ipad.mobileconfig"]);
    expect(edge.written[0]?.data).toMatch(/<key>allowUIAppInstallation<\/key>\n\s*<true\/>/);
    expect(edge.written[0]?.data).toContain(APP_STORE_BUNDLE_ID);
    expect(applied.summary.apps?.ids).toContain(APP_STORE_BUNDLE_ID);
    expect(applied.summary.restrictions).toContainEqual({
      key: "allowUIAppInstallation",
      title: "App Store on the Home Screen",
      value: true,
    });
    const page = applied.summary.homeScreen?.pages[0];
    expect(page).toContainEqual({ type: "application", bundleId: APP_STORE_BUNDLE_ID });
    expect(edge.ran.map((argv) => argv.at(-2))).toEqual(["install-profile"]);
    expect(spec.apps?.ids).not.toContain(APP_STORE_BUNDLE_ID);
    expect(spec.restrictions?.allowUIAppInstallation).toBe(false);
  });

  test("refuses to apply without a supervision identity", async () => {
    const edge = ports();
    await expect(
      apply({
        spec: device("0xABC"),
        secrets,
        env: env({ supervisionCert: undefined }),
        version: "0.1.0",
        outputPath: "dist/family-ipad.mobileconfig",
        ports: edge,
      }),
    ).rejects.toBeInstanceOf(FamdmError);
    expect(edge.written).toHaveLength(0);
    expect(edge.ran).toHaveLength(0);
  });
});

describe("loadEnv", () => {
  test("defaults cfgutil and the secrets path, and treats a blank identity as unset", () => {
    expect(
      loadEnv({
        FAMDM_SUPERVISION_CERT: "",
        FAMDM_SUPERVISION_KEY: "",
      }),
    ).toEqual({
      cfgutil: "/usr/local/bin/cfgutil",
      supervisionCert: undefined,
      supervisionKey: undefined,
      secretsPath: "secrets.yaml",
    });
  });

  test("an empty cfgutil path is an error, not the default", () => {
    expect(() => loadEnv({ FAMDM_CFGUTIL: "" })).toThrow(/FAMDM_CFGUTIL is empty/);
  });
});
