import configuredVocabulary from "../vocabulary.json" with { type: "json" };
import type { Word } from "./core.js";

/** Multiword contractions explicitly map each output word to source tokens. */
type Correction = string | { replacement: string; sourceWords: number[] };

/** Canonical hints and explicit corrections that retain their source time spans. */
export type Vocabulary = {
  terms: string[];
  corrections: Record<string, Correction>;
};

const tokens = (text: string) => text.trim().split(/\s+/u);

const replacement = (correction: Correction) =>
  typeof correction === "string" ? correction : correction.replacement;

/** Validate corrections without inventing timestamps for additional words. */
export function parseVocabulary(value: unknown): Vocabulary {
  const invalid = () => {
    throw new Error(
      "Expected vocabulary with nonempty terms and source-aligned corrections",
    );
  };
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid();
  const { terms, corrections } = value as Record<string, unknown>;
  if (
    !Array.isArray(terms) ||
    !terms.every(
      (term): term is string =>
        typeof term === "string" && !!term.trim() && !/[\r\n]/u.test(term),
    ) ||
    !corrections ||
    typeof corrections !== "object" ||
    Array.isArray(corrections)
  )
    return invalid();
  const aliases = new Set<string>();
  const normalized: Vocabulary["corrections"] = {};
  for (const [alias, correction] of Object.entries(corrections)) {
    const structured =
      correction && typeof correction === "object" && !Array.isArray(correction)
        ? (correction as Record<string, unknown>)
        : undefined;
    const term =
      typeof correction === "string" ? correction : structured?.replacement;
    if (
      !alias.trim() ||
      /[\r\n]/u.test(alias) ||
      typeof term !== "string" ||
      !term.trim() ||
      /[\r\n]/u.test(term) ||
      aliases.has(tokens(alias).join(" ").toLowerCase())
    )
      return invalid();
    const sourceLength = tokens(alias).length;
    const targetLength = tokens(term).length;
    const sourceWords = structured?.sourceWords;
    if (structured) {
      if (
        !Array.isArray(sourceWords) ||
        sourceWords.length !== targetLength ||
        !sourceWords.every(
          (count) => Number.isSafeInteger(count) && count > 0,
        ) ||
        sourceWords.reduce((sum, count) => sum + count, 0) !== sourceLength
      )
        return invalid();
    } else if (targetLength !== sourceLength && targetLength !== 1) {
      return invalid();
    }
    const key = tokens(alias).join(" ");
    aliases.add(key.toLowerCase());
    const label = tokens(term).join(" ");
    normalized[key] = structured
      ? { replacement: label, sourceWords: [...(sourceWords as number[])] }
      : label;
  }
  return {
    terms: terms.map((term) => term.trim()),
    corrections: normalized,
  };
}

/** The shared editable guide, used unless a custom vocabulary is supplied. */
export const defaultVocabulary: Vocabulary =
  parseVocabulary(configuredVocabulary);

/** Keep this dictionary short: Whisper accepts up to 224 prompt tokens. */
export function vocabularyPrompt(vocabulary: Vocabulary) {
  return [
    ...new Set([
      ...vocabulary.terms,
      ...Object.values(vocabulary.corrections).map(replacement),
    ]),
  ].join(", ");
}

/**
 * Phrases cannot cross punctuation or a >0.5s pause. Contractions cover all
 * consumed source words; other words keep their original timestamps.
 */
export function correctWords(words: Word[], vocabulary: Vocabulary): Word[] {
  const spellings = new Map<string, { terms: string[]; counts: number[] }>();
  const add = (alias: string, term: string, counts?: number[]) => {
    const terms = tokens(term);
    spellings.set(tokens(alias).join(" ").toLowerCase(), {
      terms,
      counts:
        counts ??
        (terms.length === 1 ? [tokens(alias).length] : terms.map(() => 1)),
    });
  };
  for (const term of [
    ...vocabulary.terms,
    ...Object.values(vocabulary.corrections).map(replacement),
  ]) {
    add(term, term);
    const acronym = /^([A-Z]{2,})\s*\/\s*([A-Z]{2,})$/u.exec(term);
    const left = acronym?.[1];
    const right = acronym?.[2];
    if (left && right) {
      for (const alias of [
        `${left}/${right}`,
        `${left}-${right}`,
        `${left} ${right}`,
        `${left} / ${right}`,
        `${left}/ ${right}`,
        `${left} /${right}`,
      ]) {
        spellings.set(alias.toLowerCase(), {
          terms: [term],
          counts: [tokens(alias).length],
        });
      }
    }
  }
  for (const [alias, correction] of Object.entries(vocabulary.corrections))
    add(
      alias,
      replacement(correction),
      typeof correction === "string" ? undefined : correction.sourceWords,
    );
  const matches = [...spellings]
    .map(([alias, { terms, counts }]) => ({
      terms,
      counts,
      patterns: tokens(alias).map((token, index, parts) => {
        const first = index === 0;
        const last = index === parts.length - 1;
        return new RegExp(
          `^(${first ? "[^\\p{L}\\p{N}]*?" : ""})${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(${last ? "['’]s" : ""})?(${last ? "[^\\p{L}\\p{N}]*" : ""})$`,
          "iu",
        );
      }),
    }))
    .sort((a, b) => b.patterns.length - a.patterns.length);
  const result: Word[] = [];
  for (let index = 0; index < words.length; index++) {
    let corrected = false;
    for (const { terms, counts, patterns } of matches) {
      const group = words.slice(index, index + patterns.length);
      if (
        group.length !== patterns.length ||
        group.some(
          (word, i) => i > 0 && word.start - (group[i - 1]?.end ?? 0) > 0.5,
        )
      )
        continue;
      const found = patterns.map((pattern, i) =>
        pattern.exec(group[i]?.word ?? ""),
      );
      if (found.some((match) => !match)) continue;
      let offset = 0;
      for (const [part, term] of terms.entries()) {
        const count = counts[part] as number;
        const source = group.slice(offset, offset + count);
        const first = found[offset] as RegExpExecArray;
        const last = found[offset + count - 1] as RegExpExecArray;
        result.push({
          word: `${first[1]}${term}${last[2] ?? ""}${last[3]}`,
          start: (source[0] as Word).start,
          end: Math.max(...source.map(({ end }) => end)),
        });
        offset += count;
      }
      index += group.length - 1;
      corrected = true;
      break;
    }
    if (!corrected) result.push(words[index] as Word);
  }
  // A contextual alias can consume the beginning of a longer canonical name
  // ("ask Cloud code"). Normalize canonical names after aliases, without
  // applying aliases again or allowing replacement chains.
  return Object.keys(vocabulary.corrections).length
    ? correctWords(result, { terms: vocabulary.terms, corrections: {} })
    : result;
}
