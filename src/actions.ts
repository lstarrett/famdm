import type { OperatorEnv } from "./env.ts";
import { FamdmError } from "./errors.ts";
import {
  cfgutilArguments,
  compile,
  installAppArguments,
  type Summary,
  summarize,
} from "./profile.ts";
import { openStore, type Secrets, type Spec } from "./spec.ts";

export type Ports = {
  readText: (path: string) => Promise<string> | string;
  writeFile: (path: string, data: string, mode: number) => Promise<void> | void;
  run: (argv: string[]) => Promise<{ stdout: string; stderr: string; code: number }>;
  exists: (path: string) => Promise<boolean> | boolean;
};

export type ActionInput = {
  spec: Spec;
  secrets: Secrets | undefined;
  env: OperatorEnv;
  version: string;
  outputPath: string;
  ports: Ports;
};

export type BuildResult = {
  outputPath: string;
  summary: Summary;
};

export type ApplyResult = BuildResult & {
  cfgutil: { stdout: string; stderr: string; code: number };
};

/** Write the profile at mode 0600. The result is the summary, not the XML. */
export async function build(input: ActionInput): Promise<BuildResult> {
  const xml = compile(input.spec, input.secrets, input.version);
  await input.ports.writeFile(input.outputPath, xml, 0o600);
  return { outputPath: input.outputPath, summary: summarize(input.spec) };
}

/** Install the profile, then each IPA. A store apply installs the overlay and no IPA. */
export async function apply(input: ActionInput & { store?: boolean }): Promise<ApplyResult> {
  const ecid = input.spec.ecid;
  if (ecid === undefined) {
    throw new FamdmError(
      "ecid-required",
      "The device spec has no ecid. Set it from cfgutil list before applying.",
    );
  }
  const cert = input.env.supervisionCert;
  const key = input.env.supervisionKey;
  if (cert === undefined || key === undefined) {
    throw new FamdmError(
      "supervision-identity-required",
      "Apply needs FAMDM_SUPERVISION_CERT and FAMDM_SUPERVISION_KEY.",
    );
  }
  const spec = input.store ? openStore(input.spec) : input.spec;
  if (!input.store) {
    for (const pkg of spec.packages ?? []) {
      if (!(await input.ports.exists(pkg.ipa))) {
        throw new FamdmError("ipa-missing", `No IPA at ${pkg.ipa}`);
      }
    }
  }
  const identity = { cfgutil: input.env.cfgutil, supervisionCert: cert, supervisionKey: key };
  const built = await build({ ...input, spec });
  const profile = await runCfgutil(input.ports, cfgutilArguments(identity, ecid, built.outputPath));
  if (!input.store) {
    for (const pkg of spec.packages ?? []) {
      await runCfgutil(input.ports, installAppArguments(identity, ecid, pkg.ipa));
    }
  }
  return { ...built, cfgutil: profile };
}

async function runCfgutil(
  ports: Ports,
  argv: string[],
): Promise<{ stdout: string; stderr: string; code: number }> {
  const result = await ports.run(argv);
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || `cfgutil exited ${result.code}`;
    throw new FamdmError("cfgutil-failed", detail);
  }
  return result;
}
