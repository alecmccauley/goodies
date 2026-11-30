import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import {
  handoff,
  parseBatch,
  parseHandoffConfig,
  transcriptBytes,
} from "./handoff.js";
import { inspectShorts, type ShortsSource } from "./shorts.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});
const config = {
  bucket: "public.video-test",
  region: "us-east-1",
  prefix: "videos/ready",
  expectedBucketOwner: "123456789012",
  recipientBot: "publisher",
};
const env = {
  VIDEO_HANDOFF_SOURCE_URL: "https://hkdk.events/test-source",
  VIDEO_HANDOFF_SOURCE_KEY: "synthetic-key",
};
const checksum = (body: Buffer) =>
  createHash("sha256").update(body).digest("base64");
async function fixture(duration = 2, trimStart = 0) {
  const dir = await mkdtemp(join(tmpdir(), "handoff-test-"));
  dirs.push(dir);
  const file = join(dir, "finished.mp4");
  const body = Buffer.from("synthetic MP4 bytes");
  const shortBody = Buffer.from("Shorts MP4 bytes");
  await writeFile(file, body);
  const report = {
    output: file,
    trim: { start: trimStart, end: trimStart + duration },
    words: [
      { word: "private transcript", start: trimStart, end: trimStart + 1 },
    ],
    privacy: {
      status: "not scanned",
      findings: [
        {
          text: "private-ocr@example.test",
          before: "/Users/private/preview.png",
        },
      ],
    },
    input: "/Users/private/original.mov",
    key: "never-export-this",
  };
  const reportPath = file.replace(/\.mp4$/, ".json");
  await writeFile(reportPath, JSON.stringify(report));
  const objects = new Map<
    string,
    { body: Buffer; head: Record<string, unknown> }
  >();
  const run = vi.fn(async (program: string, args: string[]) => {
    if (program === "ffprobe") {
      const seconds = args.at(-1) === file ? duration : 179;
      return {
        stdout: JSON.stringify({
          streams: [
            {
              codec_type: "video",
              width: 1080,
              height: 1920,
              duration: String(seconds),
              nb_frames: String(Math.round(seconds * 30)),
              avg_frame_rate: "30/1",
              r_frame_rate: "30/1",
            },
            { codec_type: "audio" },
          ],
          format: { duration: String(seconds) },
        }),
      };
    }
    expect(program).toBe("aws");
    expect(args).toContain("--expected-bucket-owner");
    expect(
      (await readdir(`${file}.handoff`)).some((name) =>
        name.endsWith(".event.json"),
      ),
    ).toBe(true);
    const option = (name: string) => args[args.indexOf(name) + 1] ?? "";
    const key = option("--key");
    if (args[1] === "head-object") {
      const existing = objects.get(key);
      if (!existing)
        throw Object.assign(new Error("not found"), {
          stderr: "An error occurred (404) when calling HeadObject",
        });
      return { stdout: JSON.stringify(existing.head) };
    }
    if (args[1] === "put-object") {
      // Videos are immutable creates; transcripts may be corrected in place.
      const transcript = key.endsWith("/transcript.json");
      expect(args.includes("--if-none-match")).toBe(!transcript);
      if (!transcript) expect(option("--if-none-match")).toBe("*");
      expect(option("--server-side-encryption")).toBe("AES256");
      expect(option("--content-type")).toBe(
        transcript ? "application/json" : "video/mp4",
      );
      const uploaded = await readFile(option("--body"));
      if (transcript)
        expect(JSON.parse(uploaded.toString())).toHaveProperty("words");
      else
        expect(uploaded.equals(body) || uploaded.equals(shortBody)).toBe(true);
      expect(option("--checksum-sha256")).toBe(checksum(uploaded));
      objects.set(key, {
        body: uploaded,
        head: {
          ContentLength: uploaded.length,
          ChecksumSHA256: checksum(uploaded),
          Metadata: JSON.parse(option("--metadata")),
          ServerSideEncryption: "AES256",
          ContentType: option("--content-type"),
        },
      });
      return { stdout: "{}" };
    }
    throw new Error(`Unexpected AWS operation ${args[1]}`);
  });
  const publicResponse = (bytes: Uint8Array = body) =>
    new Response(new Uint8Array([bytes[0] ?? 0]), {
      status: 206,
      headers: {
        "content-range": `bytes 0-0/${bytes.length}`,
        "content-length": "1",
        "content-type": "video/mp4",
      },
    });
  const publicFetch = vi.fn<typeof globalThis.fetch>(async (url) => {
    const key = new URL(String(url)).pathname
      .split("/")
      .slice(2)
      .map(decodeURIComponent)
      .join("/");
    const object = objects.get(key);
    if (!object)
      throw new Error("Public request must refer to uploaded object");
    if (key.endsWith("/transcript.json"))
      return new Response(new Uint8Array(object.body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    return publicResponse(object.body);
  });
  const prepareShorts = vi.fn(async (input: string, source: ShortsSource) => {
    const plan = inspectShorts(input, source);
    if (!plan.reusesInput) {
      await mkdir(dirname(plan.path), { recursive: true });
      await writeFile(plan.path, shortBody);
    }
    return plan;
  });
  const notify = vi.fn<typeof globalThis.fetch>(
    async () => new Response("accepted", { status: 202 }),
  );
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, options) => {
    if (options?.method === "GET") {
      expect(run.mock.calls.at(-1)?.[1][1]).toBe("head-object");
      if (String(url).endsWith("/transcript.json"))
        expect(options.headers).toBeUndefined();
      else expect(options.headers).toEqual({ Range: "bytes=0-0" });
      expect(options.redirect).toBe("error");
      return publicFetch(url, options);
    }
    expect(options?.method).toBe("POST");
    return notify(url, options);
  });
  const sleep = vi.fn(async (_milliseconds: number) => undefined);
  return {
    sleep,
    file,
    dir,
    body,
    report,
    reportPath,
    objects,
    run,
    publicFetch,
    publicResponse,
    notify,
    fetch,
    prepareShorts,
    shortBody,
    deps: { run, fetch, env, prepareShorts, sleep },
  };
}

test("preview contains a v4 dual-video event and transcripts, without writes or network", async () => {
  const f = await fixture();
  const before = await readdir(f.dir);
  const result = await handoff(f.file, config, {}, f.deps);
  expect(result.status).toBe("preview");
  expect(result).not.toHaveProperty("manifest");
  expect(result.event).toMatchObject({
    version: 4,
    type: "video.ready",
    bot: "publisher",
  });
  expect(result.event).not.toHaveProperty("batch");
  expect(result.event).not.toHaveProperty("transcript");
  expect(result.event).not.toHaveProperty("youtubeShortsTranscript");
  expect(result.event.urls).not.toHaveProperty("transcript");
  expect(result.event.urls).not.toHaveProperty("youtubeShortsTranscript");
  expect(result.event.transcripts.final.url).toBe(
    result.event.urls.final.replace(/video\.mp4$/, "transcript.json"),
  );
  expect(result.event.transcripts.youtubeShorts).toEqual(
    result.event.transcripts.final,
  );
  expect(result.event).not.toHaveProperty("schemaVersion");
  expect(result.event).not.toHaveProperty("videoUrl");
  expect(result.event.urls.final).toBe(
    `https://s3.us-east-1.amazonaws.com/${config.bucket}/${result.event.asset.key}`,
  );
  expect(result.event.urls.final).not.toContain("?");
  for (const text of [
    "private-ocr@",
    "/Users/",
    "never-export-this",
    "synthetic-key",
    "test-source",
    "manifest",
    "privacy",
    "private transcript",
  ])
    expect(JSON.stringify(result)).not.toContain(text);
  expect(await readdir(f.dir)).toEqual(before);
  expect(f.run.mock.calls.every(([program]) => program === "ffprobe")).toBe(
    true,
  );
  expect(f.fetch).not.toHaveBeenCalled();
  const expected = {
    text: "private transcript",
    language: "en",
    words: [{ word: "private transcript", start: 0, end: 1 }],
  };
  const body = transcriptBytes(expected);
  expect(result.event.transcripts.final).toEqual({
    url: result.event.transcripts.final.url,
    key: result.event.asset.key.replace(/video\.mp4$/, "transcript.json"),
    sha256: createHash("sha256").update(body).digest("hex"),
    bytes: body.length,
    language: "en",
  });
});

test("sending uploads the MP4 and its transcript, verifies both publicly before notification, then dedupes", async () => {
  const f = await fixture();
  const result = await handoff(
    f.file,
    config,
    { send: true, test: true },
    f.deps,
  );
  expect(result.status).toBe("webhook accepted");
  expect(f.objects.size).toBe(2);
  expect(
    f.run.mock.calls.filter(([, args]) => args[1] === "put-object"),
  ).toHaveLength(2);
  expect(f.publicFetch).toHaveBeenCalledTimes(2);
  expect(f.notify).toHaveBeenCalledTimes(1);
  const transcriptKey = result.event.asset.key.replace(
    /video\.mp4$/,
    "transcript.json",
  );
  const uploaded = f.objects.get(transcriptKey)?.body;
  expect(JSON.parse(String(uploaded))).toEqual({
    text: "private transcript",
    language: "en",
    words: [{ word: "private transcript", start: 0, end: 1 }],
  });
  expect(result.event.transcripts.final).toMatchObject({
    key: transcriptKey,
    url: result.event.urls.final.replace(/video\.mp4$/, "transcript.json"),
    bytes: uploaded?.length,
    language: "en",
  });
  expect(result.event.transcripts.final.sha256).toBe(
    createHash("sha256")
      .update(uploaded ?? Buffer.alloc(0))
      .digest("hex"),
  );
  expect(result.event.transcripts.youtubeShorts).toEqual(
    result.event.transcripts.final,
  );
  expect(JSON.stringify(result.event)).not.toContain("private transcript");
  const [url, request] = f.notify.mock.calls[0] ?? [];
  expect(url).toBe(env.VIDEO_HANDOFF_SOURCE_URL);
  expect(request?.headers).toEqual({
    "content-type": "application/json",
    "x-api-key": "synthetic-key",
  });
  expect(request?.redirect).toBe("error");
  expect(JSON.parse(String(request?.body))).toEqual(result.event);
  expect(result.event).toMatchObject({
    test: true,
    instruction:
      "TEST ONLY: Verify receipt, both public video links, and their transcripts. Do not schedule or publish.",
  });
  const receiptDir = `${f.file}.handoff`;
  const receipts = (await readdir(receiptDir)).filter((name) =>
    /^[0-9a-f]{64}\.json$/.test(name),
  );
  expect(receipts).toHaveLength(1);
  const receipt = join(receiptDir, receipts[0] ?? "");
  expect(JSON.parse(await readFile(receipt, "utf8"))).toMatchObject({
    uploaded: true,
    publicVerified: true,
    webhookAccepted: true,
  });
  expect((await stat(receiptDir)).mode & 0o777).toBe(0o700);
  expect((await stat(receipt)).mode & 0o777).toBe(0o600);
  expect(
    (await handoff(f.file, config, { send: true, test: true }, f.deps)).status,
  ).toBe("already accepted");
  expect(f.fetch).toHaveBeenCalledTimes(3);
});

test("a matching transcript report is required before sending", async () => {
  const f = await fixture();
  await rm(f.reportPath);
  await expect(handoff(f.file, config, { send: true }, f.deps)).rejects.toThrow(
    "matching transcript report",
  );
  expect(f.objects.size).toBe(0);
  expect(f.fetch).not.toHaveBeenCalled();
});

test.each(["output", "duration"])(
  "an available mismatched report blocks sending: %s",
  async (kind) => {
    const f = await fixture();
    if (kind === "output") f.report.output = "/other/final.mp4";
    else f.report.trim.end = 8;
    await writeFile(f.reportPath, JSON.stringify(f.report));
    await expect(
      handoff(f.file, config, { send: true }, f.deps),
    ).rejects.toThrow("report does not match");
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.run.mock.calls.every(([program]) => program !== "aws")).toBe(true);
  },
);

test.each(["missing without ListBucket", "concurrent immutable create"])(
  "handles AWS boundary: %s",
  async (scenario) => {
    const f = await fixture();
    const original = f.run.getMockImplementation();
    if (!original) throw new Error("Expected process fake");
    f.run.mockImplementation(async (program, args) => {
      try {
        const response = await original(program, args);
        if (
          scenario === "concurrent immutable create" &&
          args[1] === "put-object" &&
          !args.includes("application/json")
        )
          throw Object.assign(new Error("private AWS text"), {
            stderr:
              "An error occurred (PreconditionFailed) when calling PutObject",
          });
        return response;
      } catch (error) {
        if (
          scenario === "missing without ListBucket" &&
          args[1] === "head-object"
        )
          throw Object.assign(new Error("private AWS text"), {
            stderr: "An error occurred (403) when calling HeadObject",
          });
        throw error;
      }
    });
    expect((await handoff(f.file, config, { send: true }, f.deps)).status).toBe(
      "webhook accepted",
    );
  },
);

test("checksum mismatch blocks all public/network requests and never overwrites", async () => {
  const f = await fixture();
  const preview = await handoff(f.file, config, {}, f.deps);
  f.objects.set(preview.event.asset.key, {
    body: f.body,
    head: { ContentLength: f.body.length, ChecksumSHA256: "wrong" },
  });
  await expect(handoff(f.file, config, { send: true }, f.deps)).rejects.toThrow(
    "verification failed",
  );
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.run.mock.calls.some(([, args]) => args[1] === "put-object")).toBe(
    false,
  );
});

test.each([
  "private",
  "full body",
  "wrong range",
  "wrong length",
  "wrong type",
  "wrong byte",
  "oversized chunk",
  "redirect",
])("does not notify when public video verification fails: %s", async (kind) => {
  const f = await fixture();
  const headers = {
    "content-range": `bytes 0-0/${f.body.length}`,
    "content-length": "1",
    "content-type": "video/mp4",
  };
  let status = 206;
  let body = new Uint8Array([f.body[0] ?? 0]);
  if (kind === "private") status = 403;
  if (kind === "full body") status = 200;
  if (kind === "wrong range") headers["content-range"] = "bytes 0-0/999";
  if (kind === "wrong length") headers["content-length"] = "999";
  if (kind === "wrong type") headers["content-type"] = "text/html";
  if (kind === "wrong byte") body = new Uint8Array([0]);
  if (kind === "oversized chunk") body = new Uint8Array([f.body[0] ?? 0, 1]);
  if (kind === "redirect")
    f.publicFetch.mockRejectedValueOnce(new TypeError("redirect encountered"));
  else
    f.publicFetch.mockResolvedValueOnce(
      new Response(body, { status, headers }),
    );
  await expect(handoff(f.file, config, { send: true }, f.deps)).rejects.toThrow(
    "Public video verification failed",
  );
  expect(f.objects.size).toBe(1);
  expect(f.notify).not.toHaveBeenCalled();
});

test("public probe cancels an unbounded body after reading one byte", async () => {
  const f = await fixture();
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([f.body[0] ?? 0]));
    },
    cancel,
  });
  f.publicFetch.mockResolvedValueOnce(
    new Response(stream, {
      status: 206,
      headers: {
        "content-range": `bytes 0-0/${f.body.length}`,
        "content-length": "1",
        "content-type": "video/mp4",
      },
    }),
  );
  await handoff(f.file, config, { send: true }, f.deps);
  expect(cancel).toHaveBeenCalledTimes(1);
});

test("retry after a nonpublic upload reuses the object before verifying the public link", async () => {
  const f = await fixture();
  f.publicFetch.mockResolvedValueOnce(new Response("denied", { status: 403 }));
  await expect(
    handoff(f.file, config, { send: true, test: true }, f.deps),
  ).rejects.toThrow("Public video verification failed");
  const result = await handoff(
    f.file,
    config,
    { send: true, test: true },
    f.deps,
  );
  expect(result.status).toBe("webhook accepted");
  expect(
    f.run.mock.calls.filter(([, args]) => args[1] === "put-object"),
  ).toHaveLength(2);
  expect(f.notify).toHaveBeenCalledTimes(1);
});

test("uncertain test notification retries the same event; accepted test does not suppress a later normal send", async () => {
  const f = await fixture();
  for (let attempt = 0; attempt < 5; attempt++)
    f.notify.mockRejectedValueOnce(new Error("private transport diagnostic"));
  await expect(
    handoff(f.file, config, { send: true, test: true }, f.deps),
  ).rejects.toThrow("acceptance is unknown");
  const testResult = await handoff(
    f.file,
    config,
    { send: true, test: true },
    f.deps,
  );
  expect(f.notify.mock.calls[0]?.[1]?.body).toBe(
    f.notify.mock.calls[5]?.[1]?.body,
  );
  expect(
    (await handoff(f.file, config, { send: true, test: true }, f.deps)).status,
  ).toBe("already accepted");
  const normal = await handoff(f.file, config, { send: true }, f.deps);
  expect(normal.status).toBe("webhook accepted");
  expect(normal.event.id).not.toBe(testResult.event.id);
  expect(normal.event).not.toHaveProperty("test");
  expect(f.objects.size).toBe(2);
  expect(f.notify).toHaveBeenCalledTimes(7);
});

test("rejects secret config, non-Hookdeck notification URLs and oversized files before upload", async () => {
  const f = await fixture();
  expect(() =>
    parseHandoffConfig({ ...config, apiKey: "synthetic-only" }),
  ).toThrow("Unknown handoff config field");
  await expect(
    handoff(
      f.file,
      config,
      { send: true },
      {
        ...f.deps,
        env: { ...env, VIDEO_HANDOFF_SOURCE_URL: "https://example.test/leak" },
      },
    ),
  ).rejects.toThrow("HTTPS hkdk.events source");
  await truncate(f.file, 5_000_000_001);
  await expect(handoff(f.file, config, { send: true }, f.deps)).rejects.toThrow(
    "up to 5 GB",
  );
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.run.mock.calls.every(([program]) => program !== "aws")).toBe(true);
});

test("a failed video upload never probes or notifies and can be explicitly retried", async () => {
  const f = await fixture();
  const original = f.run.getMockImplementation();
  if (!original) throw new Error("Expected process fake");
  let fail = true;
  f.run.mockImplementation(async (program, args) => {
    if (args[1] === "put-object" && fail) {
      fail = false;
      throw new Error("private AWS upload diagnostic");
    }
    return original(program, args);
  });
  await expect(
    handoff(f.file, config, { send: true, test: true }, f.deps),
  ).rejects.toThrow("S3 put-object failed");
  expect(f.objects.size).toBe(0);
  expect(f.fetch).not.toHaveBeenCalled();
  expect(
    (await handoff(f.file, config, { send: true, test: true }, f.deps)).status,
  ).toBe("webhook accepted");
  expect(f.objects.size).toBe(2);
  expect(f.notify).toHaveBeenCalledTimes(1);
});

test("long-video preview plans Shorts without encoding and retimes each transcript correctly", async () => {
  const f = await fixture(200, 10);
  f.report.words = [
    { word: "Opening", start: 10, end: 11 },
    { word: "Across", start: 188.8, end: 189.3 },
    { word: "Later", start: 190, end: 191 },
  ];
  await writeFile(f.reportPath, JSON.stringify(f.report));
  const before = await readdir(f.dir);
  const result = await handoff(f.file, config, { test: true }, f.deps);
  expect(result.status).toBe("preview");
  expect(result).toHaveProperty("shortsPlan", {
    durationSeconds: 179,
    frameCount: 5370,
    reusesInput: false,
    generationRequired: true,
  });
  expect(result.event.id).toBeNull();
  expect(result.event.urls.youtubeShorts).toBeNull();
  expect(result.event.youtubeShorts).toBeNull();
  expect(result.event.transcripts.youtubeShorts).toBeNull();
  const fullWords = [
    { word: "Opening", start: 0, end: 1 },
    { word: "Across", start: 178.8, end: 179.3 },
    { word: "Later", start: 180, end: 181 },
  ];
  const fullBody = transcriptBytes({
    text: "Opening Across Later",
    language: "en",
    words: fullWords,
  });
  expect(result.event.transcripts.final).toEqual({
    url: result.event.urls.final.replace(/video\.mp4$/, "transcript.json"),
    key: result.event.asset.key.replace(/video\.mp4$/, "transcript.json"),
    sha256: createHash("sha256").update(fullBody).digest("hex"),
    bytes: fullBody.length,
    language: "en",
  });
  expect(JSON.stringify(result.event)).not.toContain("Opening");
  expect(f.prepareShorts).not.toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
  expect(await readdir(f.dir)).toEqual(before);
});

test("long send saves the exact resolved event before uploads and publishes two MP4s with their transcripts", async () => {
  const f = await fixture(200);
  f.report.words = [
    { word: "Start", start: 0, end: 1 },
    { word: "Crossing", start: 178.8, end: 179.3 },
    { word: "After", start: 180, end: 181 },
  ];
  await writeFile(f.reportPath, JSON.stringify(f.report));
  const result = await handoff(
    f.file,
    config,
    { send: true, test: true },
    f.deps,
  );
  expect(result.status).toBe("webhook accepted");
  expect(result.event.youtubeShorts?.durationSeconds).toBe(179);
  expect(result.event.asset.durationSeconds).toBe(200);
  expect(result.event.urls.youtubeShorts).not.toBe(result.event.urls.final);
  expect(f.objects.size).toBe(4);
  expect(
    [...f.objects.keys()].map((key) => key.split("/").at(-1)).sort(),
  ).toEqual(["transcript.json", "transcript.json", "video.mp4", "video.mp4"]);
  const shortTranscriptKey =
    result.event.youtubeShorts?.key.replace(/video\.mp4$/, "transcript.json") ??
    "";
  const shortTranscript = JSON.parse(
    String(f.objects.get(shortTranscriptKey)?.body),
  );
  expect(shortTranscript).toEqual({
    text: "Start Crossing",
    language: "en",
    words: [
      { word: "Start", start: 0, end: 1 },
      { word: "Crossing", start: 178.8, end: 179 },
    ],
  });
  const shortBody = f.objects.get(shortTranscriptKey)?.body;
  expect(result.event.transcripts.youtubeShorts).toEqual({
    url: result.event.urls.youtubeShorts?.replace(
      /video\.mp4$/,
      "transcript.json",
    ),
    key: shortTranscriptKey,
    sha256: createHash("sha256")
      .update(shortBody ?? Buffer.alloc(0))
      .digest("hex"),
    bytes: shortBody?.length,
    language: "en",
  });
  expect(result.event.transcripts.final.key).not.toBe(
    result.event.transcripts.youtubeShorts?.key,
  );
  expect(JSON.stringify(result.event)).not.toContain("Start Crossing");
  expect(f.publicFetch).toHaveBeenCalledTimes(4);
  expect(f.notify).toHaveBeenCalledTimes(1);
  const eventFile = join(
    `${f.file}.handoff`,
    `${result.event.id?.split(":")[1]}.event.json`,
  );
  const persisted = JSON.parse(await readFile(eventFile, "utf8"));
  expect(persisted).toEqual(result.event);
  expect(persisted).toEqual(
    JSON.parse(String(f.notify.mock.calls[0]?.[1]?.body)),
  );
  expect((await stat(eventFile)).mode & 0o777).toBe(0o600);
  expect(JSON.stringify(persisted)).not.toContain("private-ocr");
  expect(JSON.stringify(persisted)).not.toContain("/Users/");
  expect(
    (await handoff(f.file, config, { send: true, test: true }, f.deps)).status,
  ).toBe("already accepted");
  expect(f.notify).toHaveBeenCalledTimes(1);
});

test("upload-only requires send authorization before probing or preparing files", async () => {
  const f = await fixture();
  await expect(
    handoff(f.file, config, { uploadOnly: true }, f.deps),
  ).rejects.toThrow("uploadOnly requires send: true");
  expect(f.run).not.toHaveBeenCalled();
  expect(f.prepareShorts).not.toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
});

test("upload-only verifies both videos and transcripts without notifying", async () => {
  const f = await fixture(200);
  const result = await handoff(
    f.file,
    config,
    { send: true, test: true, uploadOnly: true },
    f.deps,
  );
  expect(result.status).toBe("uploaded");
  expect(result.event.version).toBe(4);
  expect(result.event.youtubeShorts?.durationSeconds).toBe(179);
  expect(result.event.urls.youtubeShorts).not.toBe(result.event.urls.final);
  expect(result.event).not.toHaveProperty("uploadOnly");
  expect(result.event).not.toHaveProperty("transcript");
  expect(f.objects.size).toBe(4);
  expect(f.prepareShorts).toHaveBeenCalledTimes(1);
  expect(f.publicFetch).toHaveBeenCalledTimes(4);
  expect(f.notify).not.toHaveBeenCalled();
  const receiptPath = join(
    `${f.file}.handoff`,
    `${result.event.id?.split(":")[1]}.json`,
  );
  expect(JSON.parse(await readFile(receiptPath, "utf8"))).toMatchObject({
    uploaded: true,
    publicVerified: true,
    webhookAccepted: false,
  });
  expect(
    JSON.parse(
      await readFile(receiptPath.replace(/\.json$/, ".event.json"), "utf8"),
    ),
  ).toEqual(result.event);

  const sent = await handoff(
    f.file,
    config,
    { send: true, test: true },
    f.deps,
  );
  expect(sent.status).toBe("webhook accepted");
  expect(sent.event).toEqual(result.event);
  expect(f.notify).toHaveBeenCalledTimes(1);
  expect(
    f.run.mock.calls.filter(([, args]) => args[1] === "put-object"),
  ).toHaveLength(4);
});

test.each([false, true])(
  "upload-only reverifies prior receipts without changing acceptance history (%s)",
  async (accepted) => {
    const f = await fixture(200);
    const first = await handoff(
      f.file,
      config,
      { send: true, uploadOnly: !accepted },
      f.deps,
    );
    const result = await handoff(
      f.file,
      config,
      { send: true, uploadOnly: true },
      f.deps,
    );
    expect(result.status).toBe("uploaded");
    expect(result.event).toEqual(first.event);
    expect(f.publicFetch).toHaveBeenCalledTimes(8);
    expect(f.notify).toHaveBeenCalledTimes(accepted ? 1 : 0);
    expect(
      f.run.mock.calls.filter(([, args]) => args[1] === "put-object"),
    ).toHaveLength(4);
    const receiptPath = join(
      `${f.file}.handoff`,
      `${result.event.id?.split(":")[1]}.json`,
    );
    expect(JSON.parse(await readFile(receiptPath, "utf8"))).toMatchObject({
      uploaded: true,
      publicVerified: true,
      webhookAccepted: accepted,
    });

    f.publicFetch
      .mockResolvedValueOnce(f.publicResponse())
      .mockResolvedValueOnce(f.publicResponse(f.shortBody))
      .mockResolvedValueOnce(
        new Response(
          new Uint8Array(
            f.objects.get(result.event.transcripts.final.key)?.body ?? [],
          ),
          { headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(new Response("denied", { status: 403 }));
    await expect(
      handoff(f.file, config, { send: true, uploadOnly: true }, f.deps),
    ).rejects.toThrow("Public transcript verification failed");
    expect(f.notify).toHaveBeenCalledTimes(accepted ? 1 : 0);
    expect(JSON.parse(await readFile(receiptPath, "utf8"))).toMatchObject({
      uploaded: true,
      publicVerified: false,
      webhookAccepted: accepted,
    });
  },
);

test("upload-only preserves the accepted event payload when batch metadata changes", async () => {
  const f = await fixture(200);
  const accepted = await handoff(
    f.file,
    config,
    { send: true, batch: { id: "original", index: 1, total: 2 } },
    f.deps,
  );
  const verified = await handoff(
    f.file,
    config,
    {
      send: true,
      uploadOnly: true,
      batch: { id: "later", index: 2, total: 3 },
    },
    f.deps,
  );
  expect(verified.status).toBe("uploaded");
  expect(verified.event.id).toBe(accepted.event.id);
  expect(verified.event.batch).toEqual({ id: "later", index: 2, total: 3 });
  expect(f.publicFetch).toHaveBeenCalledTimes(8);
  expect(f.notify).toHaveBeenCalledTimes(1);
  const receiptPath = join(
    `${f.file}.handoff`,
    `${accepted.event.id?.split(":")[1]}.json`,
  );
  expect(JSON.parse(await readFile(receiptPath, "utf8"))).toMatchObject({
    uploaded: true,
    publicVerified: true,
    webhookAccepted: true,
  });
  expect(
    JSON.parse(
      await readFile(receiptPath.replace(/\.json$/, ".event.json"), "utf8"),
    ),
  ).toEqual(accepted.event);
});

test("changing transcript content changes event identity while reusing both uploaded videos", async () => {
  const f = await fixture(200);
  const first = await handoff(
    f.file,
    config,
    { send: true, test: true },
    f.deps,
  );
  f.report.words[0] = { word: "Corrected", start: 0, end: 1 };
  await writeFile(f.reportPath, JSON.stringify(f.report));
  const second = await handoff(
    f.file,
    config,
    { send: true, test: true },
    f.deps,
  );
  expect(second.event.id).not.toBe(first.event.id);
  expect(second.event.transcripts.final.sha256).not.toBe(
    first.event.transcripts.final.sha256,
  );
  expect(second.event.transcripts.final.key).toBe(
    first.event.transcripts.final.key,
  );
  expect(second.event.urls).toEqual(first.event.urls);
  const puts = f.run.mock.calls
    .filter(([, args]) => args[1] === "put-object")
    .map(([, args]) => args[args.indexOf("--key") + 1] ?? "");
  expect(puts.filter((key) => key.endsWith("/video.mp4"))).toHaveLength(2);
  expect(puts.filter((key) => key.endsWith("/transcript.json"))).toHaveLength(
    4,
  );
  expect(
    JSON.parse(
      String(
        f.objects.get(
          first.event.asset.key.replace(/video\.mp4$/, "transcript.json"),
        )?.body,
      ),
    ).text,
  ).toBe("Corrected");
  expect(f.notify).toHaveBeenCalledTimes(2);
});

test("failed Shorts generation performs no upload or notification", async () => {
  const f = await fixture(200);
  f.prepareShorts.mockRejectedValueOnce(new Error("Synthetic encoder failure"));
  await expect(
    handoff(f.file, config, { send: true, test: true }, f.deps),
  ).rejects.toThrow("encoder failure");
  expect(f.objects.size).toBe(0);
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.run.mock.calls.every(([program]) => program !== "aws")).toBe(true);
});

test("failed Shorts upload never notifies and retry reuses the existing full video", async () => {
  const f = await fixture(200);
  const original = f.run.getMockImplementation();
  if (!original) throw new Error("Expected process fake");
  let fail = true;
  f.run.mockImplementation(async (program, args) => {
    if (
      args[1] === "put-object" &&
      args[args.indexOf("--body") + 1] !== f.file &&
      fail
    ) {
      fail = false;
      throw new Error("Synthetic Shorts upload failure");
    }
    return original(program, args);
  });
  await expect(
    handoff(f.file, config, { send: true, test: true }, f.deps),
  ).rejects.toThrow("S3 put-object failed");
  expect(f.objects.size).toBe(1);
  expect(f.notify).not.toHaveBeenCalled();
  const result = await handoff(
    f.file,
    config,
    { send: true, test: true },
    f.deps,
  );
  expect(result.status).toBe("webhook accepted");
  expect(f.objects.size).toBe(4);
  expect(
    f.run.mock.calls.filter(
      ([, args]) => args[1] === "put-object" && args.includes(f.file),
    ),
  ).toHaveLength(1);
});

test("a nonpublic Shorts URL blocks notification even after the full public video verifies", async () => {
  const f = await fixture(200);
  f.publicFetch
    .mockResolvedValueOnce(f.publicResponse())
    .mockResolvedValueOnce(new Response("denied", { status: 403 }));
  await expect(
    handoff(f.file, config, { send: true, test: true }, f.deps),
  ).rejects.toThrow("Public video verification failed");
  expect(f.objects.size).toBe(2);
  expect(f.publicFetch).toHaveBeenCalledTimes(2);
  expect(f.notify).not.toHaveBeenCalled();
});

test.each([
  { words: undefined, error: "must contain timed words" },
  { words: [{ word: "bad", start: -1, end: 1 }], error: "Invalid timed word" },
  { words: [{ word: "bad", start: 0, end: 10 }], error: "Invalid timed word" },
  {
    words: [
      { word: "later", start: 1, end: 2 },
      { word: "earlier", start: 0, end: 1 },
    ],
    error: "Invalid timed word",
  },
])(
  "invalid or missing timed words cannot silently omit the requested transcript: %#",
  async ({ words, error }) => {
    const f = await fixture();
    await writeFile(f.reportPath, JSON.stringify({ ...f.report, words }));
    await expect(
      handoff(f.file, config, { send: true }, f.deps),
    ).rejects.toThrow(error);
    expect(f.prepareShorts).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  },
);

test.each(["container", "audio"])(
  "a 179-second video with %s overrun must generate bounded Shorts",
  async (overrun) => {
    const f = await fixture(179);
    const original = f.run.getMockImplementation();
    if (!original) throw new Error("Expected process fake");
    f.run.mockImplementation(async (program, args) => {
      const response = await original(program, args);
      if (program !== "ffprobe" || args.at(-1) !== f.file) return response;
      const probe = JSON.parse(response.stdout);
      if (overrun === "container") probe.format.duration = "179.008";
      else
        probe.streams.find(
          (stream: { codec_type: string }) => stream.codec_type === "audio",
        ).duration = "179.008";
      return { stdout: JSON.stringify(probe) };
    });
    const preview = await handoff(f.file, config, { test: true }, f.deps);
    expect(preview).toHaveProperty("shortsPlan", {
      durationSeconds: 179,
      frameCount: 5370,
      reusesInput: false,
      generationRequired: true,
    });
    expect(preview.event.asset.durationSeconds).toBe(179);
    expect(preview.event.urls.youtubeShorts).toBeNull();
    expect(f.prepareShorts).not.toHaveBeenCalled();
    const sent = await handoff(
      f.file,
      config,
      { send: true, test: true },
      f.deps,
    );
    expect(sent.event.youtubeShorts?.durationSeconds).toBe(179);
    expect(sent.event.urls.youtubeShorts).not.toBe(sent.event.urls.final);
    expect(f.objects.size).toBe(4);
    expect(f.prepareShorts.mock.calls[0]?.[1]).toMatchObject({
      durationSeconds: 179,
      playbackDurationSeconds: 179.008,
    });
  },
);

test.each([
  { id: "", index: 1, total: 1 },
  { id: "batch 1", index: 1, total: 2 },
  { id: "b", index: 0, total: 2 },
  { id: "b", index: 3, total: 2 },
  { id: "b", index: 1.5, total: 2 },
  { id: "b", index: 1, total: 1001 },
  { id: "b", index: 1, total: 2, extra: true },
])("rejects an invalid batch %#", (batch) => {
  expect(() => parseBatch(batch)).toThrow("Invalid batch");
});

test("a batch is optional metadata: it never changes the event id and the first resend is already accepted", async () => {
  const f = await fixture();
  const plain = await handoff(f.file, config, { test: true }, f.deps);
  const batch = { id: "bts-2026-11-24", index: 2, total: 5 };
  const batched = await handoff(f.file, config, { test: true, batch }, f.deps);
  expect(batched.event).toMatchObject({ version: 4, batch });
  expect(Object.keys(batched.event).slice(0, 4)).toEqual([
    "version",
    "type",
    "id",
    "batch",
  ]);
  expect(batched.event.id).toBe(plain.event.id);
  const sent = await handoff(
    f.file,
    config,
    { send: true, test: true, batch },
    f.deps,
  );
  expect(JSON.parse(String(f.notify.mock.calls[0]?.[1]?.body))).toMatchObject({
    batch,
    id: plain.event.id,
  });
  const rebatched = await handoff(
    f.file,
    config,
    { send: true, test: true, batch: { id: "other", index: 1, total: 1 } },
    f.deps,
  );
  expect(sent.status).toBe("webhook accepted");
  expect(rebatched.status).toBe("already accepted");
  expect(f.notify).toHaveBeenCalledTimes(1);
});

test("a nonpublic transcript blocks notification after the video verifies", async () => {
  const f = await fixture();
  f.publicFetch
    .mockResolvedValueOnce(f.publicResponse())
    .mockResolvedValueOnce(new Response("denied", { status: 403 }));
  await expect(handoff(f.file, config, { send: true }, f.deps)).rejects.toThrow(
    "Public transcript verification failed",
  );
  expect(f.notify).not.toHaveBeenCalled();
});

test("a public transcript with different bytes blocks notification", async () => {
  const f = await fixture();
  f.publicFetch.mockResolvedValueOnce(f.publicResponse()).mockResolvedValueOnce(
    new Response('{"words":[]}', {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  await expect(handoff(f.file, config, { send: true }, f.deps)).rejects.toThrow(
    "Public transcript verification failed",
  );
  expect(f.notify).not.toHaveBeenCalled();
});

test("transient Hookdeck failures retry with backoff and the same body", async () => {
  const f = await fixture();
  f.notify
    .mockResolvedValueOnce(new Response("busy", { status: 503 }))
    .mockResolvedValueOnce(new Response("slow down", { status: 429 }))
    .mockRejectedValueOnce(new Error("timeout"));
  const result = await handoff(f.file, config, { send: true }, f.deps);
  expect(result.status).toBe("webhook accepted");
  expect(f.notify).toHaveBeenCalledTimes(4);
  expect(f.sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000, 4000]);
  expect(new Set(f.notify.mock.calls.map(([, r]) => r?.body)).size).toBe(1);
});

test("persistent 5xx stops after five attempts; other 4xx never retries", async () => {
  const f = await fixture();
  f.notify.mockResolvedValue(new Response("down", { status: 502 }));
  await expect(handoff(f.file, config, { send: true }, f.deps)).rejects.toThrow(
    "Hookdeck returned 502",
  );
  expect(f.notify).toHaveBeenCalledTimes(5);
  expect(f.sleep.mock.calls.map(([ms]) => ms)).toEqual([
    1000, 2000, 4000, 8000,
  ]);
  f.notify.mockReset();
  f.sleep.mockClear();
  f.notify.mockResolvedValue(new Response("nope", { status: 401 }));
  await expect(handoff(f.file, config, { send: true }, f.deps)).rejects.toThrow(
    "Hookdeck returned 401",
  );
  expect(f.notify).toHaveBeenCalledTimes(1);
  expect(f.sleep).not.toHaveBeenCalled();
});
