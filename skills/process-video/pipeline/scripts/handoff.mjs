#!/usr/bin/env node
import { existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  absolutePaths,
  configDirectory,
  launch,
  requireNode26,
  requireTool,
} from "./runtime.mjs";

const usage = `Usage: pnpm video:handoff <finished.mp4> [--config path] [--test] [--send]
       [--batch-id id --batch-index n --batch-total n]

Preview: pnpm video:handoff "/absolute/path/clip - snappy.mp4"
Send: pnpm video:handoff "/absolute/path/clip - snappy.mp4" --send
Test: pnpm video:handoff "/absolute/path/clip - snappy.mp4" --test --send
Default config: ~/.config/goodies/video-handoff.json
A matching pipeline JSON report with timed words is required. No new transcription is performed.
Preview is read-only and shows the prospective first-179-second YouTube Shorts plan.
--send prepares Shorts, uploads the full and Shorts MP4s with a transcript.json beside each, verifies their public links, and sends one event with transcript URLs and checksums (no inline text). No reports or OCR are uploaded.
--batch-id/--batch-index/--batch-total (all three; index is 1-based) place the clip in an ordered batch. Send one clip at a time, in order, and start the next only after the previous command succeeds.
--test tells the publishing agent to verify receipt, both links and transcripts without scheduling or publishing.
Sending uses VIDEO_HANDOFF_SOURCE_URL and VIDEO_HANDOFF_SOURCE_KEY from the environment, plus your standard AWS CLI credentials. No secret manager is required.`;

function main() {
  const args = process.argv.slice(2);
  const { values, positionals, tokens } = parseArgs({
    tokens: true,
    args,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      config: { type: "string" },
      send: { type: "boolean" },
      test: { type: "boolean" },
      "batch-id": { type: "string" },
      "batch-index": { type: "string" },
      "batch-total": { type: "string" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (
    positionals.length !== 1 ||
    extname(positionals[0]).toLowerCase() !== ".mp4"
  )
    throw new Error(usage);
  requireNode26();
  const invocationDir = process.env.INIT_CWD ?? process.cwd();
  if (!existsSync(resolve(invocationDir, positionals[0])))
    throw new Error("Finished video does not exist.");
  const config = values.config ?? join(configDirectory(), "video-handoff.json");
  if (!existsSync(resolve(invocationDir, config)))
    throw new Error(`Missing handoff configuration: ${config}`);
  const env = { ...process.env, INIT_CWD: invocationDir };
  delete env.OPENAI_API_KEY;
  requireTool("pnpm", ["--version"], env);
  requireTool("ffprobe", ["-version"], env);
  if (values.send) {
    requireTool("ffmpeg", ["-version"], env);
    requireTool("aws", ["--version"], env);
  }

  const processArgs = [
    "run",
    "handoff",
    ...absolutePaths(args, tokens, invocationDir, ["config"]),
  ];
  if (values.config === undefined) processArgs.push("--config", config);
  const inherited = [
    env.VIDEO_HANDOFF_SOURCE_URL,
    env.VIDEO_HANDOFF_SOURCE_KEY,
  ].every((value) => value?.trim() && !value.startsWith("op://"));
  if (values.send && !inherited)
    throw new Error(
      "Set VIDEO_HANDOFF_SOURCE_URL and VIDEO_HANDOFF_SOURCE_KEY in the environment before sending. For a secret manager, inject them before this command.",
    );
  delete env.OP_SERVICE_ACCOUNT_TOKEN;
  launch("pnpm", processArgs, env);
}

try {
  main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Handoff launcher failed.",
  );
  process.exitCode = 1;
}
