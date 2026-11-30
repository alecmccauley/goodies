import { randomUUID } from "node:crypto";
import { appendFileSync, constants, existsSync } from "node:fs";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { captionGroups, fps, planTrim } from "./core.js";
import { editTimeline } from "./edited-timeline.js";
import { normalizeClip, probeClip, run, videoFrameCount } from "./media.js";
import { loadPreset, parsePreset } from "./preset.js";
import { loadResume, validateResumeBounds } from "./resume.js";
import { privacyPreviews, scanClip } from "./scan.js";
import { planSpeechEdit } from "./speech-edit.js";
import { cutSpeechVideo } from "./speech-render.js";
import { fixtureTranscriber, openAiTranscriber } from "./transcribe.js";
import { collectUrlCandidates, selectedUrlRows } from "./url-review.js";
import { parseVocabulary } from "./vocabulary.js";

const usage =
  "Usage: process <input.mov> [--out <dir>] [--preset standard|<preset.json>] [--transcript <words.json>] [--vocabulary <vocabulary.json>] [--resume <workdir>] [--remove-silence] [--skip-privacy] [--dry-run]";

const skippedPrivacyReason =
  "Privacy scanning intentionally skipped at user request";

/** Process a recording or render again from completed local checkpoints. */
export async function main(args = process.argv.slice(2)) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      preset: { type: "string" },
      transcript: { type: "string" },
      vocabulary: { type: "string" },
      resume: { type: "string" },
      "remove-silence": { type: "boolean" },
      "skip-privacy": { type: "boolean" },
      "dry-run": { type: "boolean" },
    },
  });
  const [source] = positionals;
  if (
    positionals.length !== 1 ||
    !source ||
    extname(source).toLowerCase() !== ".mov"
  ) {
    throw new Error(usage);
  }
  const cwd = process.env.INIT_CWD ?? process.cwd();
  if (values.resume && (values.transcript || values.vocabulary))
    throw new Error("Resume uses the saved transcript and vocabulary");
  const input = resolve(cwd, source);
  const resumeWork = values.resume ? resolve(cwd, values.resume) : undefined;
  const saved = resumeWork ? await loadResume(resumeWork, input) : undefined;
  if (saved && values["skip-privacy"] && !saved.privacySkipped)
    throw new Error(
      "Resume retains the saved privacy mode; start a new run to skip privacy",
    );
  const skipPrivacy = saved?.privacySkipped ?? values["skip-privacy"] === true;
  const loadedPreset = await loadPreset(
    values.preset && values.preset !== "standard"
      ? resolve(cwd, values.preset)
      : "standard",
  );
  const preset =
    resumeWork && !values.preset && existsSync(join(resumeWork, "preset.json"))
      ? parsePreset(
          JSON.parse(await readFile(join(resumeWork, "preset.json"), "utf8")),
        )
      : loadedPreset.preset;
  const vocabulary =
    saved?.vocabulary ??
    parseVocabulary(
      JSON.parse(
        await readFile(
          values.vocabulary
            ? resolve(cwd, values.vocabulary)
            : loadedPreset.vocabularyPath,
          "utf8",
        ),
      ),
    );
  const { metadata } = await probeClip(input);
  const dryRun = values["dry-run"];
  if (!saved && !values.transcript && dryRun) {
    console.log(
      JSON.stringify({ input, metadata, privacySkipped: skipPrivacy }, null, 2),
    );
    return;
  }
  const key = process.env.OPENAI_API_KEY;
  if (!saved && !values.transcript && !key)
    throw new Error("Set OPENAI_API_KEY or pass --transcript");

  const runId = randomUUID();
  const dir = values.out
    ? resolve(cwd, values.out)
    : fileURLToPath(
        new URL(
          `../output/${new Date().toISOString().replace(/[:.]/g, "-")}-${runId.slice(0, 8)}/`,
          import.meta.url,
        ),
      );
  const name = basename(input, extname(input));
  const removeSilence = values["remove-silence"] === true;
  const outputName = removeSilence ? `${name} - snappy` : name;
  const output = join(dir, `${outputName}.${removeSilence ? "mp4" : "mov"}`);
  const work = resumeWork ?? join(dir, `${name}.work`);
  const runStarted = performance.now();
  if (!dryRun) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (existsSync(output) || existsSync(join(dir, `${outputName}.json`)))
      throw new Error("Output already exists; choose a new output directory");
    if (!saved) await mkdir(work, { mode: 0o700 });
  }
  const log = (stage: string, detail: Record<string, string | number> = {}) => {
    if (dryRun) return;
    const event = {
      at: new Date().toISOString(),
      runId,
      stage,
      elapsedSeconds: (performance.now() - runStarted) / 1000,
      ...detail,
    };
    appendFileSync(join(work, "progress.jsonl"), `${JSON.stringify(event)}\n`, {
      mode: 0o600,
    });
    console.error(JSON.stringify(event));
  };
  const checkpoint = async (file: string, data: unknown) => {
    if (!dryRun && !saved)
      await writeFile(join(work, file), `${JSON.stringify(data)}\n`, {
        flag: "wx",
        mode: 0o600,
      });
  };
  const scratch = await mkdtemp(join(tmpdir(), "vid-render-"));
  try {
    await checkpoint("source.json", { input, metadata, vocabulary });
    await checkpoint("preset.json", preset);
    log(saved ? "resuming" : "normalizing", saved ? { work } : {});
    const publicDir = join(scratch, "public");
    await mkdir(publicDir, { mode: 0o700 });
    const normalized = join(scratch, "normalized.mov");
    let variableTiming: boolean;
    const copyFlags = constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE;
    if (saved) {
      await copyFile(saved.normalized, normalized, copyFlags);
      variableTiming = saved.vfrOrNon30;
    } else {
      variableTiming = await normalizeClip(input, normalized);
      if (!dryRun) {
        await copyFile(normalized, join(work, "source.mov"), copyFlags);
        await chmod(join(work, "source.mov"), 0o600);
      }
    }
    const normalizedProbe = await probeClip(normalized);
    if (saved && normalizedProbe.metadata.vfrOrNon30)
      throw new Error("Resume source must already be normalized to 30 fps");
    const { video } = normalizedProbe;
    const frameCount = videoFrameCount(video);
    if (!saved) log("transcribing");
    const words =
      saved?.words ??
      (await (values.transcript
        ? fixtureTranscriber(resolve(cwd, values.transcript), vocabulary)
        : openAiTranscriber(key ?? "", vocabulary))(normalized));
    await checkpoint("transcript.json", words);
    log(saved ? "transcript-reused" : "transcribed", { words: words.length });
    const { stderr } = await run("ffmpeg", [
      "-hide_banner",
      "-nostats",
      "-i",
      normalized,
      "-map",
      "0:a:0",
      "-af",
      "silencedetect=noise=-35dB:d=0.25",
      "-f",
      "null",
      "-",
    ]);
    const trim = planTrim(words, stderr, frameCount / fps);
    if (trim.flagged) console.error(`flagged: ${trim.reason}`);
    const result = {
      input,
      metadata: {
        ...metadata,
        vfrOrNon30: metadata.vfrOrNon30 || variableTiming,
      },
      normalization: { fps, frameCount },
      trim,
      words,
      vocabulary,
    };
    const startFrame = Math.round(trim.start * fps);
    const frames =
      Math.min(frameCount, Math.round(trim.end * fps)) - startFrame;
    if (saved) validateResumeBounds(saved, startFrame, frames);
    const edit = removeSilence
      ? planSpeechEdit(words, startFrame, frames, preset.speech)
      : undefined;
    if (dryRun) {
      console.log(
        JSON.stringify(
          { ...result, preset, edit, privacySkipped: skipPrivacy },
          null,
          2,
        ),
      );
      return;
    }

    const { renderClip } = await import("./render.js");
    if (!saved && !skipPrivacy) log("privacy-scanning");
    const skippedScan = skipPrivacy
      ? {
          intentionallySkipped: true,
          findings: [],
          reason: skippedPrivacyReason,
          llm: "skipped" as const,
          ocrSeconds: 0,
          coverage: {
            firstFrame: startFrame,
            lastFrame: startFrame + frames - 1,
            sourceFrames: frames,
          },
        }
      : undefined;
    let lastOcrLog = 0;
    const scan =
      saved?.scan ??
      skippedScan ??
      (await scanClip(normalized, scratch, startFrame, frames, undefined, {
        recordsDir: work,
        onReview: async (samples) => {
          const candidates = collectUrlCandidates(samples);
          const path = join(work, "url-review.json");
          const review = {
            urls: candidates.map(({ id, url, firstSeconds, lastSeconds }) => ({
              id,
              url,
              firstSeconds,
              lastSeconds,
            })),
            selectedIds: candidates.length ? null : ([] as number[] | null),
          };
          await checkpoint("url-review.json", review);
          if (!candidates.length) {
            log("url-review-complete", { candidates: 0, selected: 0 });
            return new Set<string>();
          }
          log("url-review-required", {
            candidates: candidates.length,
            path,
          });
          console.error(
            "Emails are hidden automatically. Choose URLs to hide:",
          );
          for (const candidate of candidates)
            console.error(
              `${candidate.id}. ${candidate.url} (${candidate.firstSeconds.toFixed(1)}–${candidate.lastSeconds.toFixed(1)}s)`,
            );
          let ids: number[];
          if (process.stdin.isTTY) {
            const terminal = createInterface({
              input: process.stdin,
              output: process.stderr,
            });
            try {
              while (true) {
                const answer = (
                  await terminal.question(
                    "URL numbers, separated by commas (Enter hides none): ",
                  )
                ).trim();
                ids = answer ? answer.split(",").map(Number) : [];
                try {
                  selectedUrlRows(candidates, ids);
                  break;
                } catch {
                  console.error(
                    "Choose numbers from the list, or Enter for none.",
                  );
                }
              }
            } finally {
              terminal.close();
            }
          } else {
            console.error(
              `Waiting for selectedIds in ${path}; [] hides no URLs.`,
            );
            while (true) {
              await setTimeout(1000);
              let selection: { selectedIds?: unknown };
              try {
                selection = JSON.parse(await readFile(path, "utf8"));
              } catch (error) {
                if (error instanceof SyntaxError) continue;
                throw error;
              }
              if (selection.selectedIds === null) continue;
              if (!Array.isArray(selection.selectedIds))
                throw new Error(
                  "URL selection must be an array of URL numbers",
                );
              ids = selection.selectedIds;
              selectedUrlRows(candidates, ids);
              break;
            }
          }
          await writeFile(
            path,
            `${JSON.stringify({ ...review, selectedIds: ids })}\n`,
          );
          log("url-review-complete", {
            candidates: candidates.length,
            selected: new Set(ids).size,
          });
          return selectedUrlRows(candidates, ids);
        },
        onProgress: (pass, event) => {
          if (
            event.stage !== "ocr" ||
            event.completed === event.total ||
            event.completed % 10 === 0 ||
            Date.now() - lastOcrLog > 30_000
          ) {
            log(`ocr-${pass}`, {
              phase: event.stage,
              completed: event.completed,
              total: event.total,
              scanElapsedSeconds: event.elapsedSeconds,
              ...(event.frame !== undefined
                ? {
                    frame: event.frame,
                    videoSeconds: event.videoSeconds ?? event.frame / fps,
                  }
                : {}),
            });
            lastOcrLog = Date.now();
          }
        },
      }));
    await checkpoint("privacy-scan.json", scan);
    log(
      skipPrivacy
        ? "privacy-skipped"
        : saved
          ? "privacy-reused"
          : "privacy-scanned",
      {
        findings: scan.findings.length,
        review: scan.llm,
        status: scan.reason ?? "complete",
      },
    );
    const edited = edit ? editTimeline(words, scan.findings, edit) : undefined;
    const renderStart = edited ? 0 : startFrame;
    const renderFrames = edit?.outputFrames ?? frames;
    const renderFindings = edited?.findings ?? scan.findings;
    const renderGroups = edited?.groups ?? captionGroups(words);
    const renderResult = {
      ...result,
      ...(edit && edited
        ? {
            sourceTrim: trim,
            sourceNormalization: result.normalization,
            normalization: { fps, frameCount: renderFrames },
            trim: {
              start: 0,
              end: renderFrames / fps,
              flagged: edit.flagged,
              reason: edit.reason ?? "Speech-based edit",
            },
            words: edited.words,
            edit,
          }
        : {}),
      preset,
    };
    await writeFile(
      join(work, saved ? `render-plan-${runId}.json` : "render-plan.json"),
      `${JSON.stringify({
        ...renderResult,
        startFrame: renderStart,
        frames: renderFrames,
        groups: renderGroups,
        findings: renderFindings,
      })}\n`,
      { flag: "wx", mode: 0o600 },
    );
    let renderSource = normalized;
    if (edit) {
      log("speech-editing", {
        inputSeconds: frames / fps,
        outputSeconds: renderFrames / fps,
      });
      renderSource = join(work, `edited-source-${runId}.mov`);
      let lastCutPercent = -10;
      await cutSpeechVideo(
        normalized,
        renderSource,
        {
          inputFrames: frameCount,
          outputFrames: edit.outputFrames,
          segments: edit.segments.map((segment) => ({
            ...segment,
            startFrame: segment.startFrame + edit.sourceStartFrame,
            endFrame: segment.endFrame + edit.sourceStartFrame,
          })),
        },
        (progress) => {
          const percent = Math.floor(progress * 100);
          if (
            percent >= lastCutPercent + 10 ||
            (percent === 100 && lastCutPercent !== 100)
          ) {
            log("speech-editing", { percent });
            lastCutPercent = percent;
          }
        },
      );
      if (
        videoFrameCount((await probeClip(renderSource)).video) !== renderFrames
      )
        throw new Error(
          "Edited source frame count does not match the speech plan",
        );
    }
    await copyFile(renderSource, join(publicDir, "source.mov"), copyFlags);
    const started = performance.now();
    log("rendering");
    let lastRenderPercent = -5;
    const mov = await renderClip(
      scratch,
      {
        startFrame: renderStart,
        frames: renderFrames,
        groups: renderGroups,
        captionTopPercent: preset.captions.topPercent,
        branding: preset.branding,
        blur: renderFindings.map(({ start, boxes }, id) => ({
          id,
          start,
          boxes,
        })),
      },
      (progress) => {
        const percent = Math.floor(progress * 100);
        if (
          percent >= lastRenderPercent + 5 ||
          (percent === 100 && lastRenderPercent !== 100)
        ) {
          log("rendering", { percent });
          lastRenderPercent = percent;
        }
      },
      { ...preset.render, container: removeSilence ? "mp4" : "mov" },
    );
    const renderSeconds = (performance.now() - started) / 1000;
    const previews = join(scratch, "previews");
    const previewName = `${outputName}.privacy`;
    let reason = scan.reason;
    const findings = renderFindings.length
      ? await privacyPreviews(
          renderSource,
          mov,
          previews,
          renderStart,
          renderFindings,
        ).catch(() => {
          reason ??= "thumbnail extraction failed";
          return [];
        })
      : [];
    log("saving", { previewCount: findings.length });
    const sidecar = JSON.stringify(
      {
        ...renderResult,
        renderSeconds,
        privacy: {
          intentionallySkipped: skipPrivacy || undefined,
          status: reason
            ? "not scanned"
            : findings.length
              ? "findings"
              : "no findings",
          reason,
          llm: scan.llm,
          ocrSeconds: scan.ocrSeconds,
          findings: findings.map(({ before, after, ...finding }) => ({
            ...finding,
            before: join(previewName, before),
            after: join(previewName, after),
          })),
        },
        output,
        work,
        runId,
        resumedFrom: saved ? work : undefined,
      },
      null,
      2,
    );
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await copyFile(mov, output, constants.COPYFILE_EXCL);
    await chmod(output, 0o600);
    let ownsPreviews = false;
    try {
      if (findings.length) {
        const target = join(dir, previewName);
        await mkdir(target, { mode: 0o700 });
        ownsPreviews = true;
        await cp(previews, target, { recursive: true });
      }
      await writeFile(join(dir, `${outputName}.json`), `${sidecar}\n`, {
        flag: "wx",
        mode: 0o600,
      });
    } catch (error) {
      await rm(output);
      if (ownsPreviews) await rm(join(dir, previewName), { recursive: true });
      throw error;
    }
    console.log(output);
    log("complete", {
      output,
      privacy: reason
        ? "not scanned"
        : findings.length
          ? "findings"
          : "no findings",
    });
  } catch (error) {
    log("failed");
    throw error;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Video processing failed",
    );
    process.exitCode = 1;
  });
}
