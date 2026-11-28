import type { OperatorEnv } from "./env.ts";
import { FamdmError } from "./errors.ts";
import { cfgutilArguments, compile, type Summary, summarize } from "./profile.ts";
import type { Secrets, Spec } from "./spec.ts";

export type Ports = {
  readText: (path: string) => Promise<string> | string;
  writeFile: (path: string, data: string, mode: number) => Promise<void> | void;
  run: (argv: string[]) => Promise<{ stdout: string; stderr: string; code: number }>;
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

/** Build the profile, then install it with cfgutil. */
export async function apply(input: ActionInput): Promise<ApplyResult> {
  if (input.spec.ecid === undefined) {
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
  const built = await build(input);
  const result = await input.ports.run(
    cfgutilArguments(
      { cfgutil: input.env.cfgutil, supervisionCert: cert, supervisionKey: key },
      input.spec.ecid,
      built.outputPath,
    ),
  );
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || `cfgutil exited ${result.code}`;
    throw new FamdmError("cfgutil-failed", detail);
  }
  return { ...built, cfgutil: result };
}
