import { describe, expect, test } from "bun:test";
import { apply, build, type Ports } from "../src/actions.ts";
import { loadEnv, type OperatorEnv } from "../src/env.ts";
import { FamdmError } from "../src/errors.ts";
import { parseSpec, SETTINGS_BUNDLE_ID, type Secrets, type Spec } from "../src/spec.ts";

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

function ports(): Ports & {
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
    run: (argv) => {
      ran.push(argv);
      return Promise.resolve({ stdout: "ok", stderr: "", code: 0 });
    },
  };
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
