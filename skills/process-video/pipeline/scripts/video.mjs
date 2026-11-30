#!/usr/bin/env node
import { existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  absolutePaths,
  launch,
  requireNode26,
  requireTool,
  root,
} from "./runtime.mjs";

const usage = `Usage: pnpm video <clip.mov> [--out dir] [--resume workdir] [--preset path] [--skip-privacy] [--dry-run]

Check a recording: pnpm video /absolute/clip.mov --dry-run
Process a recording: pnpm video /absolute/clip.mov
Uses the standard preset and renders a shortened video, preserving the original recording.
Also accepts --transcript words.json and --vocabulary vocabulary.json.
Set OPENAI_API_KEY in your environment for new transcription; no secret manager is required.
Input must be 1080x1920 with no rotation metadata; use pnpm video:prepare first if needed.
--skip-privacy explicitly skips OCR, email blurs and URL review; the report records "not scanned".
Handoff is separate: pnpm video:handoff <finished.mp4> [--config <local.json>] [--send]`;

function main() {
  const args = process.argv.slice(2);
  const { values, positionals, tokens } = parseArgs({
    tokens: true,
    args,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      out: { type: "string" },
      resume: { type: "string" },
      preset: { type: "string" },
      transcript: { type: "string" },
      vocabulary: { type: "string" },
      "remove-silence": { type: "boolean" },
      "skip-privacy": { type: "boolean" },
      "dry-run": { type: "boolean" },
      send: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (values.send)
    throw new Error(
      "Use the separate pnpm video:handoff command with --send after reviewing the finished video.",
    );
  if (
    positionals.length !== 1 ||
    extname(positionals[0]).toLowerCase() !== ".mov"
  )
    throw new Error(usage);
  requireNode26();
  const invocationDir = process.env.INIT_CWD ?? process.cwd();
  if (!existsSync(resolve(invocationDir, positionals[0])))
    throw new Error("Input recording does not exist.");

  const env = { ...process.env, INIT_CWD: invocationDir };
  requireTool("pnpm", ["--version"], env);
  requireTool("ffmpeg", ["-version"], env);
  requireTool("ffprobe", ["-version"], env);
  if (!values["dry-run"] && !values.resume && !values["skip-privacy"]) {
    const nativeVision = process.env.VIDEO_OCR_ENGINE
      ? process.env.VIDEO_OCR_ENGINE === "vision"
      : process.platform === "darwin";
    requireTool(nativeVision ? "swift" : "uv", ["--version"], env);
  }
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (
    process.platform === "darwin" &&
    !env.CHROME_HEADLESS_SHELL &&
    existsSync(chrome)
  )
    env.CHROME_HEADLESS_SHELL = chrome;

  const processArgs = [
    "run",
    "process",
    ...absolutePaths(args, tokens, invocationDir, [
      "out",
      "resume",
      "preset",
      "transcript",
      "vocabulary",
    ]),
  ];
  if (!values.preset && !values.resume)
    processArgs.push("--preset", join(root, "presets/standard.json"));
  if (!values["remove-silence"]) processArgs.push("--remove-silence");
  if (
    !values.resume &&
    !values.transcript &&
    !values["dry-run"] &&
    (!env.OPENAI_API_KEY?.trim() || env.OPENAI_API_KEY.startsWith("op://"))
  )
    throw new Error(
      "Set OPENAI_API_KEY in the environment, or pass --transcript with saved timed words. For a secret manager, inject the key before this command.",
    );
  delete env.OP_SERVICE_ACCOUNT_TOKEN;
  launch("pnpm", processArgs, env);
}

try {
  main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Video launcher failed.",
  );
  process.exitCode = 1;
}
