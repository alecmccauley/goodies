import { readFile } from "node:fs/promises";
import type { Word } from "./core.js";
import { run } from "./media.js";
import { OpenAiError } from "./openai-error.js";
import {
  correctWords,
  defaultVocabulary,
  type Vocabulary,
  vocabularyPrompt,
} from "./vocabulary.js";

/** Produce source-relative words for a local video. */
export type Transcriber = (input: string) => Promise<Word[]>;

/** Validate and sort word timestamps returned by any transcript source. */
export function parseWords(value: unknown): Word[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (w: Word) =>
        w &&
        typeof w.word === "string" &&
        w.word.trim() &&
        Number.isFinite(w.start) &&
        Number.isFinite(w.end) &&
        w.start >= 0 &&
        w.end >= w.start,
    )
  )
    throw new Error(
      "Expected an array of words with valid start and end times",
    );
  return value
    .map(({ word, start, end }) => ({ word: word.trim(), start, end }))
    .sort((a, b) => a.start - b.start);
}

export const fixtureTranscriber =
  (path: string, vocabulary = defaultVocabulary): Transcriber =>
  async () =>
    correctWords(
      parseWords(JSON.parse(await readFile(path, "utf8"))),
      vocabulary,
    );

/** Request word timestamps using the temporary Whisper adapter. */
export async function openAiWords(
  audio: Blob,
  key: string,
  request = fetch,
  vocabulary: Vocabulary = defaultVocabulary,
) {
  // OpenAI shuts down whisper-1 on 2027-02-26. Replace this adapter before then.
  const body = new FormData();
  body.set("file", audio, "audio.mp3");
  body.set("model", "whisper-1");
  body.set("response_format", "verbose_json");
  body.set("timestamp_granularities[]", "word");
  const prompt = vocabularyPrompt(vocabulary);
  if (prompt) body.set("prompt", prompt);
  const response = await request(
    "https://api.openai.com/v1/audio/transcriptions",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body,
      signal: AbortSignal.timeout(120_000),
    },
  );
  if (!response.ok) {
    const data: { error?: { message?: unknown } } | null = await response
      .json()
      .catch(() => null);
    throw new OpenAiError(
      "transcription",
      response.status,
      data?.error?.message,
      key,
    );
  }
  const { words, text } = (await response.json()) as {
    words?: unknown;
    text?: string;
  };
  return correctWords(
    parseWords(words ?? (text?.trim() === "" ? [] : undefined)),
    vocabulary,
  );
}

export const openAiTranscriber =
  (key: string, vocabulary = defaultVocabulary): Transcriber =>
  async (input) => {
    const limit = 25_000_000;
    const { stdout } = await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-i",
        input,
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-b:a",
        "64k",
        "-f",
        "mp3",
        "pipe:1",
      ],
      { encoding: "buffer", maxBuffer: limit + 1 },
    ).catch(() => {
      throw new Error("Could not extract audio within OpenAI's 25 MB limit");
    });
    if (stdout.length > limit)
      throw new Error("Audio exceeds OpenAI's 25 MB limit");
    return openAiWords(
      new Blob([new Uint8Array(stdout)], { type: "audio/mpeg" }),
      key,
      fetch,
      vocabulary,
    );
  };
