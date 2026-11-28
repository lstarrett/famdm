import { access, chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { ZodError } from "zod";
import { apply, build, type Ports } from "./actions.ts";
import { loadEnv } from "./env.ts";
import { FamdmError } from "./errors.ts";
import { parseSecrets, parseSpec, type Secrets } from "./spec.ts";
import { appVersion } from "./version.ts";

function usage(): string {
  return "Usage: famdm build <spec> [-o <path>] | famdm apply <spec> [--store]";
}

type Command =
  | { command: "build"; specPath: string; outputPath: string | undefined }
  | { command: "apply"; specPath: string; store: boolean };

function parseArgs(argv: string[]): Command {
  const [command, specPath, ...rest] = argv;
  if ((command !== "build" && command !== "apply") || specPath === undefined) {
    throw new FamdmError("usage", usage());
  }
  if (command === "apply") {
    if (rest.length === 0) return { command, specPath, store: false };
    if (rest.length === 1 && rest[0] === "--store") return { command, specPath, store: true };
    throw new FamdmError("usage", usage());
  }
  if (rest.length === 0) return { command, specPath, outputPath: undefined };
  if (rest.length === 2 && rest[0] === "-o" && rest[1] !== undefined && rest[1] !== "") {
    return { command, specPath, outputPath: rest[1] };
  }
  throw new FamdmError("usage", usage());
}

function isEnoent(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  return error.code === "ENOENT";
}

function ports(): Ports {
  return {
    readText: (path) => readFile(path, "utf8"),
    writeFile: async (path, data, mode) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data, { mode });
      await chmod(path, mode);
    },
    exists: async (path) => {
      try {
        await access(path);
        return true;
      } catch (error) {
        if (isEnoent(error)) return false;
        throw error;
      }
    },
    run: async (argv) => {
      const [bin, ...args] = argv;
      if (bin === undefined) {
        throw new FamdmError("cfgutil-missing", "cfgutil path is empty");
      }
      try {
        const proc = Bun.spawn([bin, ...args], { stdout: "pipe", stderr: "pipe" });
        const [stdout, stderr, code] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        return { stdout, stderr, code };
      } catch (error) {
        if (isEnoent(error)) {
          throw new FamdmError(
            "cfgutil-missing",
            `${bin} was not found. Install Apple Configurator, then Install Automation Tools.`,
          );
        }
        throw error;
      }
    },
  };
}

function formatFailure(error: unknown): string {
  if (error instanceof FamdmError) return error.message;
  if (error instanceof ZodError) {
    return error.issues
      .map((issue) => {
        const path = issue.path.map(String).join(".");
        return path === "" ? issue.message : `${path}: ${issue.message}`;
      })
      .join("\n");
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

async function loadSecrets(path: string): Promise<Secrets | undefined> {
  try {
    return parseSecrets(await readFile(path, "utf8"));
  } catch (error) {
    if (isEnoent(error)) return undefined;
    throw error;
  }
}

async function main(): Promise<void> {
  const command = parseArgs(process.argv.slice(2));
  const env = loadEnv(process.env);
  const spec = parseSpec(await readFile(command.specPath, "utf8"));
  const secrets = await loadSecrets(env.secretsPath);
  const version = appVersion(process.env.APP_VERSION ?? "");
  const outputPath =
    command.command === "build" && command.outputPath !== undefined
      ? command.outputPath
      : `dist/${spec.id}.mobileconfig`;
  const input = { spec, secrets, env, version, outputPath, ports: ports() };
  const result =
    command.command === "apply"
      ? await apply({ ...input, store: command.store })
      : await build(input);
  console.log(JSON.stringify({ outputPath: result.outputPath, summary: result.summary }, null, 2));
}

if (import.meta.main) {
  main().then(
    () => undefined,
    (error: unknown) => {
      console.error(formatFailure(error));
      process.exitCode = 1;
    },
  );
}
