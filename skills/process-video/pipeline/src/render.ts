import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import type { ClipProps } from "./composition.js";
import { type PipelinePreset, standardPreset } from "./preset.js";

/** Render H.264 and AAC once into the requested local video container. */
export async function renderClip(
  scratch: string,
  inputProps: ClipProps,
  onProgress?: (progress: number) => void,
  settings: PipelinePreset["render"] & {
    container?: "mov" | "mp4";
  } = standardPreset.render,
) {
  const nativeMac = process.platform === "darwin";
  const maximumConcurrency = availableParallelism();
  const configuredConcurrency = process.env.VIDEO_RENDER_CONCURRENCY;
  const concurrency =
    configuredConcurrency === undefined
      ? Math.min(settings.concurrency, maximumConcurrency)
      : Number(configuredConcurrency);
  if (
    (configuredConcurrency !== undefined &&
      !/^[1-9]\d*$/.test(configuredConcurrency)) ||
    !Number.isSafeInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > maximumConcurrency
  )
    throw new Error(
      `VIDEO_RENDER_CONCURRENCY must be an integer from 1 to ${maximumConcurrency}`,
    );
  const serveUrl = await bundle({
    entryPoint: fileURLToPath(new URL("./composition.tsx", import.meta.url)),
    publicDir: join(scratch, "public"),
    outDir: join(scratch, "bundle"),
    webpackOverride: (config) => ({
      ...config,
      resolve: {
        ...config.resolve,
        extensionAlias: { ".js": [".js", ".ts", ".tsx"] },
      },
    }),
  });
  const browserExecutable = process.env.CHROME_HEADLESS_SHELL ?? null;
  // ANGLE accelerates browser graphics (including blur); HTML layout and JS
  // still run on the CPU. The existing Chrome executable supports new headless.
  const browserOptions = {
    browserExecutable,
    ...(nativeMac
      ? {
          chromeMode: "chrome-for-testing" as const,
          chromiumOptions: { gl: settings.macGraphics },
        }
      : {}),
  };
  const composition = await selectComposition({
    serveUrl,
    id: "CaptionedClip",
    inputProps,
    ...browserOptions,
  });
  const mov = join(scratch, `clip.${settings.container ?? "mov"}`);
  await renderMedia({
    serveUrl,
    composition,
    inputProps,
    ...browserOptions,
    concurrency,
    codec: "h264",
    audioCodec: "aac",
    // Require VideoToolbox on native macOS instead of silently encoding on CPU.
    // Hardware encoding uses a bitrate target rather than x264's CRF control.
    ...(nativeMac
      ? {
          hardwareAcceleration: settings.macHardwareAcceleration,
          videoBitrate: settings.videoBitrate,
        }
      : {}),
    outputLocation: mov,
    onProgress: ({ progress }) => onProgress?.(progress),
  });
  return mov;
}
