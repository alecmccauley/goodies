import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

const script = resolve(import.meta.dirname, "../scripts/prepare.mjs");
let fixture: string;
let bin: string;
let input: string;
let output: string;
let capture: string;
let metadata: string;
function executable(name: string, body: string) {
  writeFileSync(join(bin, name), `#!${process.execPath}\n${body}\n`, {
    mode: 0o700,
  });
}
beforeEach(() => {
  fixture = mkdtempSync(join(tmpdir(), "video-prepare-"));
  bin = join(fixture, "bin");
  mkdirSync(bin);
  input = join(fixture, "source ; $(not-a-command).mp4");
  output = join(fixture, "prepared.mov");
  capture = join(fixture, "capture.json");
  metadata = join(fixture, "metadata.json");
  writeFileSync(input, "original");
  writeFileSync(
    metadata,
    JSON.stringify({
      streams: [
        {
          codec_type: "video",
          width: 1920,
          height: 1080,
          sample_aspect_ratio: "1:1",
          color_transfer: "bt709",
        },
        { codec_type: "audio" },
      ],
    }),
  );
  executable(
    "ffprobe",
    `
    if(process.argv[2]==='-version')process.exit(0);
    const fs=require('node:fs');
    if(process.argv.at(-1)===process.env.PREPARE_TEST_INPUT) console.log(fs.readFileSync(process.env.PREPARE_TEST_METADATA,'utf8'));
    else console.log(JSON.stringify({streams:[{codec_type:'video',width:1080,height:1920,avg_frame_rate:'30/1'},{codec_type:'audio'}]}));
  `,
  );
  executable(
    "ffmpeg",
    `
    if(process.argv[2]==='-version')process.exit(0);
    const fs=require('node:fs');
    fs.writeFileSync(process.env.PREPARE_TEST_CAPTURE,JSON.stringify(process.argv.slice(2)));
    fs.writeFileSync(process.argv.at(-1),'prepared');
    process.exit(Number(process.env.PREPARE_TEST_EXIT??0));
  `,
  );
});
afterEach(() => rmSync(fixture, { recursive: true, force: true }));
function run(args: string[], env: Record<string, string> = {}) {
  const childEnv = { ...process.env };
  delete childEnv.INIT_CWD;
  return spawnSync(process.execPath, [script, ...args], {
    cwd: fixture,
    encoding: "utf8",
    env: {
      ...childEnv,
      PATH: bin,
      PREPARE_TEST_INPUT: input,
      PREPARE_TEST_CAPTURE: capture,
      PREPARE_TEST_METADATA: metadata,
      ...env,
    },
  });
}
test("prepares into a new path, fits landscape without stretching and passes paths literally", () => {
  const result = run([input, "--out", output]);
  expect(result.status, result.stderr).toBe(0);
  const args = JSON.parse(readFileSync(capture, "utf8")) as string[];
  expect(args).toContain(input);
  expect(args[args.indexOf("-vf") + 1]).toContain(
    "force_original_aspect_ratio=decrease",
  );
  expect(args[args.indexOf("-vf") + 1]).toContain("pad=1080:1920");
  expect(readFileSync(input, "utf8")).toBe("original");
  expect(readFileSync(output, "utf8")).toBe("prepared");
});
test("does not overwrite a source or existing destination", () => {
  writeFileSync(output, "keep me");
  expect(run([input, "--out", output]).status).toBe(1);
  expect(readFileSync(output, "utf8")).toBe("keep me");
  expect(existsSync(capture)).toBe(false);
});
test("rotates metadata into pixels and clears inherited rotation", () => {
  writeFileSync(
    metadata,
    JSON.stringify({
      streams: [
        {
          codec_type: "video",
          width: 1920,
          height: 1080,
          side_data_list: [{ rotation: -90 }],
        },
        { codec_type: "audio" },
      ],
    }),
  );
  expect(run([input, "--out", output]).status).toBe(0);
  const args = JSON.parse(readFileSync(capture, "utf8")) as string[];
  expect(args).toContain("-noautorotate");
  expect(args[args.indexOf("-display_rotation") + 1]).toBe("0");
  expect(args[args.indexOf("-vf") + 1]).toContain("transpose=clock");
});
test("failure does not publish a partial output", () => {
  const result = run([input, "--out", output], { PREPARE_TEST_EXIT: "8" });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("FFmpeg preparation failed");
  expect(existsSync(output)).toBe(false);
  expect(readFileSync(input, "utf8")).toBe("original");
});
test("refuses recordings without audio before conversion", () => {
  writeFileSync(
    metadata,
    JSON.stringify({
      streams: [{ codec_type: "video", width: 1920, height: 1080 }],
    }),
  );
  const result = run([input, "--out", output]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("video and audio");
  expect(existsSync(capture)).toBe(false);
});
