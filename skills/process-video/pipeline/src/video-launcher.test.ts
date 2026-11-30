import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

const launcher = resolve(import.meta.dirname, "../scripts/video.mjs");
const handoffLauncher = resolve(import.meta.dirname, "../scripts/handoff.mjs");
const root = resolve(import.meta.dirname, "..");
let fixture: string;
let bin: string;
let config: string;
let clip: string;
let capture: string;

function executable(name: string, body: string) {
  writeFileSync(join(bin, name), `#!${process.execPath}\n${body}\n`, {
    mode: 0o700,
  });
}

beforeEach(() => {
  fixture = mkdtempSync(join(tmpdir(), "video-launcher-"));
  bin = join(fixture, "bin");
  config = join(fixture, ".config/goodies");
  capture = join(fixture, "capture.json");
  clip = join(fixture, "recording with spaces.mov");
  mkdirSync(bin);
  mkdirSync(config, { recursive: true });
  writeFileSync(clip, "fixture");
  for (const tool of ["ffmpeg", "ffprobe", "swift", "uv", "aws"])
    executable(tool, "process.exit(0)");
  executable(
    "pnpm",
    `
    if (process.argv[2] === '--version') process.exit(0);
    const fs = require('node:fs');
    fs.writeFileSync(process.env.VIDEO_TEST_CAPTURE, JSON.stringify({
      args: process.argv.slice(2), cwd: process.cwd(),
      initCwd: process.env.INIT_CWD,
      key: process.env.OPENAI_API_KEY,
      serviceToken: process.env.OP_SERVICE_ACCOUNT_TOKEN,
      unexpected: process.env.UNEXPECTED_FROM_ENV,
      chrome: process.env.CHROME_HEADLESS_SHELL,
      sourceUrl: process.env.VIDEO_HANDOFF_SOURCE_URL,
      sourceKey: process.env.VIDEO_HANDOFF_SOURCE_KEY,
    }));
    process.exit(Number(process.env.VIDEO_TEST_EXIT ?? 0));
  `,
  );
  executable(
    "op",
    `
    if (process.argv[2] === '--version') process.exit(0);
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    fs.writeFileSync(process.env.VIDEO_TEST_OP_CAPTURE, JSON.stringify({
      args, token: process.env.OP_SERVICE_ACCOUNT_TOKEN,
      unexpected: process.env.UNEXPECTED_FROM_ENV,
    }));
    const command = args.slice(args.indexOf('--') + 1);
    const child = require('node:child_process').spawnSync(command[0], command.slice(1), {
      stdio: 'inherit', env: { ...process.env, OPENAI_API_KEY: 'fixture-resolved-key',
        VIDEO_HANDOFF_SOURCE_URL: 'https://hkdk.events/fixture',
        VIDEO_HANDOFF_SOURCE_KEY: 'fixture-hookdeck-key' },
    });
    process.exit(child.status ?? 1);
  `,
  );
});

afterEach(() => rmSync(fixture, { recursive: true, force: true }));

function run(
  args: string[],
  env: Record<string, string> = {},
  script = launcher,
) {
  const childEnv = { ...process.env };
  delete childEnv.OPENAI_API_KEY;
  delete childEnv.OP_SERVICE_ACCOUNT_TOKEN;
  delete childEnv.INIT_CWD;
  delete childEnv.VIDEO_HANDOFF_SOURCE_URL;
  delete childEnv.VIDEO_HANDOFF_SOURCE_KEY;
  return spawnSync(process.execPath, [script, ...args], {
    cwd: fixture,
    encoding: "utf8",
    env: {
      ...childEnv,
      HOME: fixture,
      PATH: `${bin}:${process.env.PATH}`,
      VIDEO_TEST_CAPTURE: capture,
      VIDEO_TEST_OP_CAPTURE: `${capture}.op`,
      ...env,
    },
  });
}

const invocation = () => JSON.parse(readFileSync(capture, "utf8"));

test("uses the standard preset and silence removal without 1Password during a dry run", () => {
  const result = run([clip, "--dry-run"]);
  expect(result.status, result.stderr).toBe(0);
  expect(invocation()).toMatchObject({
    args: [
      "run",
      "process",
      clip,
      "--dry-run",
      "--preset",
      join(root, "presets/standard.json"),
      "--remove-silence",
    ],
    cwd: root,
    initCwd: realpathSync(fixture),
  });
  expect(() => readFileSync(`${capture}.op`)).toThrow();
});

test("forwards custom paths literally and does not duplicate the preset or silence flag", () => {
  const out = "output with spaces; $(ignored)";
  const preset = "custom preset.json";
  const result = run([
    clip,
    "--out",
    resolve(fixture, out),
    "--preset",
    resolve(fixture, preset),
    "--remove-silence",
    "--dry-run",
  ]);
  expect(result.status, result.stderr).toBe(0);
  expect(invocation().args).toEqual([
    "run",
    "process",
    clip,
    "--out",
    resolve(fixture, out),
    "--preset",
    resolve(fixture, preset),
    "--remove-silence",
    "--dry-run",
  ]);
});

test.each(["--resume", "--transcript"])("skips credentials for %s", (flag) => {
  const result = run([clip, flag, "saved file"]);
  expect(result.status, result.stderr).toBe(0);
  expect(() => readFileSync(`${capture}.op`)).toThrow();
  if (flag === "--resume") expect(invocation().args).not.toContain("--preset");
});

test.each([
  { engine: "vision", tool: "swift" },
  { engine: "paddle", tool: "uv" },
])(
  "requires $tool normally but skips its check with --skip-privacy",
  ({ engine, tool }) => {
    const checked = join(fixture, "ocr-tool-called");
    for (const name of ["swift", "uv"])
      executable(
        name,
        "require('node:fs').writeFileSync(process.env.VIDEO_TEST_OCR_CHECK, process.argv[1]); process.exit(19)",
      );
    const env = {
      VIDEO_OCR_ENGINE: engine,
      VIDEO_TEST_OCR_CHECK: checked,
      OPENAI_API_KEY: "fixture-transcription-key",
    };
    const normal = run([clip], env);
    expect(normal.status).toBe(1);
    expect(normal.stderr).toContain(`Required tool unavailable: ${tool}`);
    expect(readFileSync(checked, "utf8")).toBe(join(bin, tool));
    rmSync(checked);

    const skipped = run([clip, "--skip-privacy"], env);
    expect(skipped.status, skipped.stderr).toBe(0);
    expect(invocation().args).toContain("--skip-privacy");
    expect(invocation().key).toBe("fixture-transcription-key");
    expect(() => readFileSync(checked)).toThrow();
    expect(() => readFileSync(`${capture}.op`)).toThrow();
  },
);

test("uses an inherited API key and keeps an unneeded service account token out of the child", () => {
  const result = run([clip], {
    OPENAI_API_KEY: "fixture-inherited-key",
    OP_SERVICE_ACCOUNT_TOKEN: "fixture-unused-token",
  });
  expect(result.status, result.stderr).toBe(0);
  expect(invocation().key).toBe("fixture-inherited-key");
  expect(invocation().serviceToken).toBeUndefined();
  expect(() => readFileSync(`${capture}.op`)).toThrow();
});

test("requires an injected API key and never loads local secret-manager files", () => {
  writeFileSync(
    join(config, "video-pipeline-service-account.env"),
    "OP_SERVICE_ACCOUNT_TOKEN=fixture-service-secret\n",
  );
  const result = run([clip]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Set OPENAI_API_KEY in the environment");
  expect(result.stderr).not.toContain("fixture-service-secret");
  expect(() => readFileSync(capture)).toThrow();
  expect(() => readFileSync(`${capture}.op`)).toThrow();
});

test("rejects unresolved secret references without printing their contents", () => {
  const result = run([clip], {
    OPENAI_API_KEY: "op://Example/private/credential",
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Set OPENAI_API_KEY");
  expect(result.stderr).not.toContain("op://");
});

test("propagates process failure and identifies missing tools before starting a run", () => {
  const failed = run([clip, "--dry-run"], { VIDEO_TEST_EXIT: "17" });
  expect(failed.status).toBe(17);
  rmSync(join(bin, "ffprobe"));
  const missing = run([clip, "--dry-run"], { PATH: bin });
  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain("ffprobe");
});

test("help requires no credentials or media tools", () => {
  const result = run(["--help"], { PATH: dirname(process.execPath) });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("pnpm video");
  expect(() => readFileSync(capture)).toThrow();
});

test("keeps sending separate from processing", () => {
  const result = run([clip, "--send"]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("video:handoff");
  expect(() => readFileSync(capture)).toThrow();
  expect(() => readFileSync(`${capture}.op`)).toThrow();
});

function handoff(args: string[] = [], env: Record<string, string> = {}) {
  const movie = join(fixture, "finished - snappy.mp4");
  writeFileSync(movie, "fixture");
  writeFileSync(join(config, "video-handoff.json"), "{}");
  return run([movie, ...args], env, handoffLauncher);
}

test("handoff preview uses the default local config without loading credentials", () => {
  const result = handoff();
  expect(result.status, result.stderr).toBe(0);
  expect(invocation().args).toEqual([
    "run",
    "handoff",
    join(fixture, "finished - snappy.mp4"),
    "--config",
    join(config, "video-handoff.json"),
  ]);
  expect(invocation().serviceToken).toBeUndefined();
  expect(() => readFileSync(`${capture}.op`)).toThrow();
});

test("handoff passes batch flags through to the sender", () => {
  const result = handoff([
    "--batch-id",
    "bts-1",
    "--batch-index",
    "2",
    "--batch-total",
    "5",
  ]);
  expect(result.status, result.stderr).toBe(0);
  expect(invocation().args).toEqual(
    expect.arrayContaining([
      "--batch-id",
      "bts-1",
      "--batch-index",
      "2",
      "--batch-total",
      "5",
    ]),
  );
});

test("handoff can preview the Shorts plan without ffmpeg but refuses a send before credentials when it is missing", () => {
  rmSync(join(bin, "ffmpeg"));
  const preview = handoff(["--test"], { PATH: bin });
  expect(preview.status, preview.stderr).toBe(0);
  expect(invocation().args).toContain("--test");
  rmSync(capture);
  const send = handoff(["--test", "--send"], { PATH: bin });
  expect(send.status).toBe(1);
  expect(send.stderr).toContain("ffmpeg");
  expect(() => readFileSync(capture)).toThrow();
  expect(() => readFileSync(`${capture}.op`)).toThrow();
});

test.each([{ flags: [] }, { flags: ["--test"] }])(
  "handoff send uses injected credentials and preserves test mode %j",
  ({ flags }) => {
    const result = handoff(["--send", ...flags], {
      VIDEO_HANDOFF_SOURCE_URL: "https://hkdk.events/example",
      VIDEO_HANDOFF_SOURCE_KEY: "fixture-hookdeck-key",
      OPENAI_API_KEY: "fixture-unused-key",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(invocation().sourceKey).toBe("fixture-hookdeck-key");
    expect(invocation().key).toBeUndefined();
    expect(invocation().args.includes("--test")).toBe(flags.includes("--test"));
    expect(`${result.stdout}${result.stderr}`).not.toContain(
      "fixture-hookdeck-key",
    );
    expect(() => readFileSync(`${capture}.op`)).toThrow();
  },
);

test("handoff with inherited resolved source credentials skips op and preserves literal config arguments", () => {
  const custom = join(fixture, "custom ; $(ignored).json");
  writeFileSync(custom, "{}");
  const result = handoff(["--config", custom, "--send"], {
    VIDEO_HANDOFF_SOURCE_URL: "https://hkdk.events/inherited",
    VIDEO_HANDOFF_SOURCE_KEY: "fixture-inherited-secret",
    OP_SERVICE_ACCOUNT_TOKEN: "fixture-unused-token",
  });
  expect(result.status, result.stderr).toBe(0);
  expect(invocation().args).toEqual([
    "run",
    "handoff",
    join(fixture, "finished - snappy.mp4"),
    "--config",
    custom,
    "--send",
  ]);
  expect(invocation().sourceKey).toBe("fixture-inherited-secret");
  expect(invocation().serviceToken).toBeUndefined();
  expect(() => readFileSync(`${capture}.op`)).toThrow();
  expect(() => readFileSync(join(fixture, "ignored"))).toThrow();
});

test.each<Record<string, string>>([
  {},
  { VIDEO_HANDOFF_SOURCE_URL: "https://hkdk.events/example" },
  {
    VIDEO_HANDOFF_SOURCE_URL: "op://Example/handoff/url",
    VIDEO_HANDOFF_SOURCE_KEY: "op://Example/handoff/key",
  },
])("handoff rejects missing or unresolved source credentials %#", (env) => {
  const result = handoff(["--send"], env);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    "Set VIDEO_HANDOFF_SOURCE_URL and VIDEO_HANDOFF_SOURCE_KEY",
  );
  expect(result.stderr).not.toContain("op://");
  expect(() => readFileSync(capture)).toThrow();
  expect(() => readFileSync(`${capture}.op`)).toThrow();
});

test("handoff help needs no config/tools, while child failures propagate", () => {
  const help = run(
    ["--help"],
    { PATH: dirname(process.execPath) },
    handoffLauncher,
  );
  expect(help.status, help.stderr).toBe(0);
  expect(help.stdout).toContain("video:handoff");
  expect(handoff([], { VIDEO_TEST_EXIT: "19" }).status).toBe(19);
});

/** Exercise the real package manager: pnpm replaces INIT_CWD in nested scripts. */
function realNestedPnpm() {
  const pnpmEntry = process.env.npm_execpath;
  if (!pnpmEntry) throw new Error("Run integration tests through pnpm test");
  executable(
    "pnpm",
    `
    const child = require('node:child_process').spawnSync(process.execPath,
      [${JSON.stringify(pnpmEntry)}, ...process.argv.slice(2)], {stdio:'inherit',env:process.env});
    process.exit(child.status ?? 1);
  `,
  );
  executable(
    "ffprobe",
    `
    if (process.argv[2] === '-version') process.exit(0);
    require('node:fs').writeFileSync(process.env.VIDEO_TEST_CAPTURE, JSON.stringify({input:process.argv.at(-1)}));
    console.log(JSON.stringify({
      streams:[{codec_type:'video',width:1080,height:1920,duration:'2',nb_frames:'60',avg_frame_rate:'30/1',r_frame_rate:'30/1'},{codec_type:'audio'}],
      format:{duration:'2'}
    }));
  `,
  );
}

test("real nested pnpm preserves relative input, preset and vocabulary paths", () => {
  realNestedPnpm();
  const preset = JSON.parse(
    readFileSync(join(root, "presets/standard.json"), "utf8"),
  );
  preset.vocabularyFile = "my-vocabulary.json";
  writeFileSync(join(fixture, "my-preset.json"), JSON.stringify(preset));
  writeFileSync(
    join(fixture, "my-vocabulary.json"),
    JSON.stringify({ terms: [], corrections: {} }),
  );
  const result = run([
    "recording with spaces.mov",
    "--preset=my-preset.json",
    "--vocabulary",
    "my-vocabulary.json",
    "--out",
    "edited videos",
    "--dry-run",
  ]);
  expect(result.status, result.stderr).toBe(0);
  expect(invocation().input).toBe(realpathSync(clip));
  const report = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
  expect(report.input).toBe(realpathSync(clip));
  expect(report.metadata).toMatchObject({ width: 1080, height: 1920 });
}, 20000);

test("real nested pnpm preserves relative handoff input and config paths", () => {
  realNestedPnpm();
  const movie = join(fixture, "finished.mp4");
  writeFileSync(movie, "synthetic mp4");
  writeFileSync(
    join(fixture, "finished.json"),
    JSON.stringify({
      output: realpathSync(movie),
      trim: { start: 0, end: 2 },
      words: [{ word: "Hello", start: 0, end: 1 }],
    }),
  );
  writeFileSync(
    join(fixture, "handoff.json"),
    JSON.stringify({
      bucket: "example-video-bucket",
      region: "us-east-1",
      prefix: "bts",
      expectedBucketOwner: "123456789012",
      recipientBot: "publisher",
    }),
  );
  const result = run(
    ["finished.mp4", "--config=handoff.json"],
    {},
    handoffLauncher,
  );
  expect(result.status, result.stderr).toBe(0);
  expect(invocation().input).toBe(realpathSync(movie));
  const preview = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
  expect(preview.status).toBe("preview");
  expect(preview.event.bot).toBe("publisher");
  expect(preview.event.asset.bucket).toBe("example-video-bucket");
}, 20000);

test("freezes every path option before a package manager can change cwd", () => {
  const result = run([
    clip,
    "--out=edited videos",
    "--resume",
    "saved work",
    "--preset=standard",
    "--transcript=timed words.json",
    "--vocabulary",
    "vocabulary.json",
    "--dry-run",
  ]);
  expect(result.status, result.stderr).toBe(0);
  const cwd = realpathSync(fixture);
  expect(invocation().args).toEqual(
    expect.arrayContaining([
      `--out=${join(cwd, "edited videos")}`,
      "--resume",
      join(cwd, "saved work"),
      "--preset=standard",
      `--transcript=${join(cwd, "timed words.json")}`,
      "--vocabulary",
      join(cwd, "vocabulary.json"),
    ]),
  );
});
