import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Every installed skill contains its runtime; no enclosing repository is needed.
export const root = fileURLToPath(new URL("../", import.meta.url));
export const configDirectory = () => join(homedir(), ".config/goodies");

export function requireNode26() {
  if (Number(process.versions.node.split(".")[0]) !== 26)
    throw new Error(
      "The video pipeline requires Node 26. Activate Node 26 before running this command.",
    );
}

export function requireTool(command, args, env) {
  const result = spawnSync(command, args, { env, stdio: "ignore" });
  if (result.error || result.status !== 0)
    throw new Error(
      `Required tool unavailable: ${command}. See the process-video README for setup.`,
    );
}

/** pnpm resets INIT_CWD for nested scripts, so freeze paths at the outer invocation. */
export function absolutePaths(args, tokens, cwd, pathOptions) {
  const result = [...args];
  for (const token of tokens) {
    if (token.kind === "positional")
      result[token.index] = resolve(cwd, token.value);
    if (token.kind !== "option" || !pathOptions.includes(token.name)) continue;
    if (token.name === "preset" && token.value === "standard") continue;
    const value = resolve(cwd, token.value);
    if (token.inlineValue) result[token.index] = `${token.rawName}=${value}`;
    else result[token.index + 1] = value;
  }
  return result;
}

/** Stream logs and preserve exit status without a runtime limit or output buffer. */
export function launch(command, args, env) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: "inherit" });
  if (result.error)
    throw new Error(`Could not start ${command}. Check the local tool setup.`);
  process.exitCode = result.status ?? 1;
}
