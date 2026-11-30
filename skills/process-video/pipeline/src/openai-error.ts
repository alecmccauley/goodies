import { redact } from "./privacy.js";

export function safeErrorDetail(message: unknown, key?: string) {
  return typeof message === "string"
    ? redact(key ? message.replaceAll(key, "[redacted]") : message)
        // Strip control characters that can alter terminal output.
        // biome-ignore lint/suspicious/noControlCharactersInRegex: sanitizing provider text
        .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 300)
    : "";
}

export class OpenAiError extends Error {
  constructor(
    operation: string,
    status: number,
    message: unknown,
    key: string,
  ) {
    const detail = safeErrorDetail(message, key);
    super(
      `OpenAI ${operation} failed (HTTP ${status})${detail ? `: ${detail}` : ""}`,
    );
  }
}
