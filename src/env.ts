import { FamdmError } from "./errors.ts";

const DEFAULT_CFGUTIL = "/usr/local/bin/cfgutil";
const DEFAULT_SECRETS = "secrets.yaml";

export type OperatorEnv = {
  cfgutil: string;
  supervisionCert: string | undefined;
  supervisionKey: string | undefined;
  secretsPath: string;
};

/** Operational configuration from the environment. See ARCHITECTURE.md#configuration-layers. */
export function loadEnv(source: Record<string, string | undefined>): OperatorEnv {
  return {
    cfgutil: requiredOrDefault(source.FAMDM_CFGUTIL, DEFAULT_CFGUTIL, "FAMDM_CFGUTIL"),
    // A blank cert or key counts as unset, so a copied .env.example still builds.
    supervisionCert: blankToUndefined(source.FAMDM_SUPERVISION_CERT),
    supervisionKey: blankToUndefined(source.FAMDM_SUPERVISION_KEY),
    secretsPath: requiredOrDefault(source.FAMDM_SECRETS, DEFAULT_SECRETS, "FAMDM_SECRETS"),
  };
}

function blankToUndefined(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  return value;
}

function requiredOrDefault(value: string | undefined, fallback: string, name: string): string {
  if (value === undefined) return fallback;
  if (value === "") throw new FamdmError("env-invalid", `${name} is empty`);
  return value;
}
