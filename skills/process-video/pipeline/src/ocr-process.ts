import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { safeErrorDetail } from "./openai-error.js";
import { parseOcr } from "./privacy.js";

export type OcrProgress = {
  stage: "models-loading" | "models-ready" | "ocr";
  completed: number;
  total: number;
  elapsedSeconds: number;
  frame?: number;
  videoSeconds?: number;
};

function parseProgress(line: string): OcrProgress {
  const value = JSON.parse(line);
  if (
    !value ||
    !["models-loading", "models-ready", "ocr"].includes(value.stage) ||
    !Number.isSafeInteger(value.completed) ||
    !Number.isSafeInteger(value.total) ||
    value.completed < 0 ||
    value.total < value.completed ||
    !Number.isFinite(value.elapsedSeconds) ||
    value.elapsedSeconds < 0 ||
    (value.stage === "ocr" &&
      (!Number.isSafeInteger(value.frame) ||
        value.frame < 0 ||
        !Number.isFinite(value.videoSeconds) ||
        value.videoSeconds < 0))
  )
    throw new Error("Invalid OCR progress");
  return {
    stage: value.stage,
    completed: value.completed,
    total: value.total,
    elapsedSeconds: value.elapsedSeconds,
    ...(value.stage === "ocr"
      ? { frame: value.frame, videoSeconds: value.videoSeconds }
      : {}),
  };
}

/** Stream safe progress without a deadline; durable detections remain on disk on failure. */
export async function runOcrProcess(
  command: string,
  args: string[],
  results: string,
  frames: number[],
  onProgress?: (event: OcrProgress) => void,
) {
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;
  delete env.OP_SERVICE_ACCOUNT_TOKEN;
  const child = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env,
  });
  let stderr = "";
  let progressError: Error | undefined;
  child.stderr.on("data", (data: Buffer) => {
    stderr = (stderr + data.toString()).slice(-8192);
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on("line", (line) => {
    if (progressError) return;
    try {
      const event = parseProgress(line);
      onProgress?.(event);
    } catch {
      progressError = new Error("Invalid OCR progress");
      child.kill();
    }
  });
  try {
    await new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => {
        if (progressError) return reject(progressError);
        if (code === 0) return resolve();
        const detail = safeErrorDetail(
          stderr.trim().split(/\r?\n/).at(-1) ?? "",
          process.env.OPENAI_API_KEY,
        );
        reject(
          new Error(
            `OCR process exited with ${signal ? `signal ${signal}` : `code ${code}`}${detail ? `: ${detail}` : ""}`,
          ),
        );
      });
    });
  } finally {
    lines.close();
  }
  const records: unknown[] = [];
  const input = createReadStream(results, { encoding: "utf8" });
  const resultLines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of resultLines) records.push(JSON.parse(line));
  } finally {
    resultLines.close();
    input.destroy();
  }
  return parseOcr(records, frames);
}
