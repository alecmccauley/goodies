#!/usr/bin/env python3
"""Flag candidate AI-writing patterns in prose, by line, and report sentence-length spread.

Flags are places to look, not verdicts: confirm each by reading and leave legitimate uses alone.
A clean scan does not mean good writing; the scanner cannot see missing specifics, repeated
ideas or weak structure. Fenced code, inline code and URLs are ignored, except that leaked
chatbot markup is caught anywhere outside fenced code.

Usage: scan_prose.py [FILE ...]   (reads stdin when no file is given)
"""
import argparse
import re
import statistics
import sys
from pathlib import Path

I = re.I
SENTENCE_START = r'(?:^|(?<=[.!?:]\s))'
RESIDUE = 'Chat residue and artefacts (conclusive: remove)'
EDGES = 'Openings, endings and meta-commentary'
SHAPES = 'Staged sentence shapes'
FILLER = 'Filler and stacked hedges'
TRANSITIONS = 'Sentence-initial formal transitions'
VOCABULARY = 'Stock vocabulary'
FORMATTING = 'Formatting'
RHYTHM = 'Rhythm and punctuation'

CHECKS = [
    (RESIDUE, 'assistant framing', re.compile(r'^\s*(?:Certainly|Absolutely|Of course)[!,]|\bI hope (?:this|that) helps\b|'
                                            r"\blet me know if you(?:'d| would) like\b|\bgreat question\b|"
                                            r"\byou(?:'re| are) absolutely right\b|\bI(?:'d| would) be (?:happy|glad) to\b|"
                                            r"\b(?:here(?:'s| is)|below is) (?:a|an|the|your) (?:revised|updated|improved|rewritten|polished|refined)\b", I)),
    (RESIDUE, 'self-reference', re.compile(r'\bas an AI\b|\bas a (?:large )?language model\b|\bknowledge cut-?off\b|'
                                         r'\bas of my last (?:update|training)\b', I)),
    (RESIDUE, 'leaked markup', re.compile(r'turn\d+(?:search|view|news|fetch)\d+|oaicite|contentReference\[|\[cite(?::\s*\d+)?\]|'
                                        r'utm_source=chatgpt|\[span_\d+\]|attached_file', I)),
    (RESIDUE, 'placeholder', re.compile(r'\[(?:Your|Insert|Company|Client|Recipient|Name|Date)\b[^\]\n]{0,30}\]')),
    (EDGES, 'scene-setting opener', re.compile(r"\bin today's\b|\b(?:ever|rapidly|constantly)[- ](?:evolving|changing|shifting)\b|"
                                             r'\bfast-paced\b|\bas we navigate\b|\bin the (?:realm|world|landscape) of\b', I)),
    (EDGES, 'meta-commentary', re.compile(r"\bin this (?:post|article|guide|piece|essay|document|section),? (?:we|I)(?:'ll| will)\b|"
                                        r"\blet(?:'s| us) (?:dive|delve) in\b|\blet(?:'s| us) break (?:this|it) down\b|"
                                        r'\bwithout further ado\b', I)),
    (EDGES, 'closing label', re.compile(SENTENCE_START + r'(?:In conclusion|In summary|To summari[sz]e|To sum up|In short|Overall|'
                                        r'Ultimately|All in all|At the end of the day|Bottom line|Key takeaways?)\b', I)),
    (EDGES, 'engagement hook', re.compile(r"\bwhat do you think\?|\blet me know in the comments\b|\bshare your thoughts\b|"
                                        r"\bI(?:'m| am) (?:thrilled|excited|humbled|delighted) to (?:announce|share)\b", I)),
    (SHAPES, 'negative parallelism', re.compile(r'\bnot (?:just|only|merely|simply) (?:about )?[^.!?\n]{1,80}?,?\s+but\b|'
                                              r"\b(?:it|this|that|they|these|those)(?:'s| is|'re| are| was| were)(?:n't| not) "
                                              r'(?:just |only |merely |simply |about )?[^.!?\n]{1,60}?[.;,:—–-]+\s*'
                                              r"(?:it|this|that|they|these|those)(?:'s| is|'re| are| was| were)\b", I)),
    (SHAPES, '"X, not Y" contrast', re.compile(r',\s+not\s+(?:a |an |the )?[\w-]+(?: [\w-]+){0,3}[.;]', I)),
    (SHAPES, 'stacked negation', re.compile(SENTENCE_START + r'Not (?:a|an|the|just|only)\b[^.!?\n]{1,40}\.\s+Not\b')),
    (SHAPES, 'self-answered question', re.compile(SENTENCE_START + r"[A-Z][\w']*(?:\s+[\w']+){0,3}\?(?=\s+[A-Z][^?.!\n]{0,60}[.!])")),
    (SHAPES, 'throat-clearing pivot', re.compile(r"\bhere(?:'s| is) (?:the thing|why|the deal|the kicker|the catch|the truth)\b|"
                                               r"\bthe (?:reality|truth) is\b|\blet(?:'s| me) be (?:clear|honest|direct)\b|"
                                               r'\bmake no mistake\b', I)),
    (SHAPES, 'colon reveal', re.compile(r"\b(?:the|and the|but the|here's the) (?:catch|kicker|twist|trick|secret|"
                                      r'upshot|takeaway|lesson|result|answer|reality|truth)(?: is)?\s*:(?!\S)', I)),
    (SHAPES, 'self-applause', re.compile(SENTENCE_START + r"(?:And (?:that|this|it)|That|This|It) (?:matters|changes everything)[.!]|"
                                         + SENTENCE_START + r"(?:And (?:that|this)|That|This)(?:'s| is) (?:huge|the (?:whole )?point|"
                                         r'everything|the difference)[.!]')),
    (SHAPES, 'trailing significance clause', re.compile(r',\s+(?:thereby |thus )?(?:highlighting|underscoring|showcasing|'
                                                       r'emphasi[sz]ing|reflecting|demonstrating|illustrating|signall?ing|'
                                                       r'cementing|solidifying|reinforcing|underlining|paving the way|'
                                                       r'setting the stage|contributing to|fostering)\b', I)),
    (SHAPES, '"serves as" / "stands as"', re.compile(r'\b(?:serves?|serving|stands?|standing) as (?:a|an|the)\b', I)),
    (SHAPES, 'false range', re.compile(r'\bfrom (?:\w+ ){0,2}(?:small|tiny|intimate|local|individual|everyday|humble|solo|'
                                       r'startups?|beginners?|novices?)\b[^.,;\n]{0,40}\bto (?:\w+ ){0,2}(?:large|global|massive|'
                                       r'enterprises?|multinationals?|world|experts?|seasoned|professionals?)\b', I)),
    (SHAPES, 'empty analogy', re.compile(r'\bless (?:a|an|of a) [^,.;\n]{1,30}[,;] more (?:a|an|of a)\b', I)),
    (FILLER, 'editorial filler', re.compile(r"\bit(?:'s| is) (?:important|worth|crucial|essential) to (?:note|mention|remember|"
                                          r"emphasi[sz]e)\b|\b(?:it(?:'s| is) )?worth noting\b|\bit goes without saying\b|"
                                          r'\bneedless to say\b|\bin essence\b|\bat its core\b|\bwhen it comes to\b|'
                                          r'\bplays? an? (?:crucial|vital|key|pivotal|significant|important|critical) role\b|'
                                          r'\b(?:stands? as )?a testament to\b', I)),
    (FILLER, 'stacked hedge', re.compile(r'\b(?:may|might|could|can) (?:potentially|possibly|perhaps|conceivably)\b|'
                                       r'\b(?:potentially|perhaps|possibly) (?:could|may|might)\b', I)),
    (TRANSITIONS, 'formal transition', re.compile(SENTENCE_START + r'(?:Moreover|Furthermore|Additionally|Consequently|Notably|'
                                                  r'Importantly|Crucially|Interestingly|Thus|Hence|Indeed)\b')),
]

STOCK = {
    'delve': r'delv(?:e|es|ed|ing)', 'leverage': r'leverag(?:e|es|ed|ing)', 'utilize': r'utili[sz](?:e|es|ed|ing|ation)',
    'harness': r'harness(?:es|ed|ing)?(?= (?:the|its|their|our|this|these|your)\b)','foster': r'foster(?:s|ed|ing)?', 'underscore': r'underscor(?:e|es|ed|ing)',
    'showcase': r'showcas(?:e|es|ed|ing)', 'streamline': r'streamlin(?:e|es|ed|ing)', 'elevate': r'elevat(?:e|es|ed|ing)',
    'empower': r'empower(?:s|ed|ing|ment)?', 'unlock': r'unlock(?:s|ed|ing)?', 'unleash': r'unleash(?:es|ed|ing)?',
    'navigate (abstract)': r'navigat(?:e|es|ed|ing)(?: \w+){0,4} (?:complexit|landscape|challenge|waters|uncertaint)\w*',
    'embark': r'embark(?:s|ed|ing)?', 'resonate': r'resonat(?:e|es|ed|ing)', 'revolutionize': r'revolutioni[sz](?:e|es|ed|ing)',
    'robust': r'robust(?:ly|ness)?', 'seamless': r'seamless(?:ly)?', 'crucial': r'crucial(?:ly)?', 'pivotal': r'pivotal',
    'comprehensive': r'comprehensive(?:ly)?', 'holistic': r'holistic(?:ally)?', 'meticulous': r'meticulous(?:ly)?',
    'intricate': r'intricate(?:ly)?', 'commendable': r'commendabl[ey]', 'vibrant': r'vibrant', 'multifaceted': r'multi-?faceted',
    'transformative': r'transformative', 'groundbreaking': r'groundbreaking', 'unprecedented': r'unprecedented',
    'invaluable': r'invaluable', 'nuanced': r'nuanced', 'bustling': r'bustling', 'nestled': r'nestled',
    'tapestry': r'tapestr(?:y|ies)', 'realm': r'realms?', 'landscape': r'landscapes?', 'testament': r'testaments?',
    'paradigm': r'paradigms?', 'synergy': r'synerg(?:y|ies|istic)', 'myriad': r'myriad', 'plethora': r'plethora',
    'game-changer': r'game[- ]chang(?:er|ers|ing)', 'cutting-edge': r'cutting[- ]edge', 'load-bearing': r'load[- ]bearing',
    'genuinely': r'genuinely', 'palpable': r'palpabl[ey]', 'camaraderie': r'camaraderie', 'amidst': r'amidst',
}
STOCK_RE = re.compile(r'\b(?:' + '|'.join(f'(?P<w{i}>{p})' for i, p in enumerate(STOCK.values())) + r')\b', I)
STOCK_NAMES = list(STOCK)

BOLD_LABEL = re.compile(r'^\s*(?:[-*+]|\d+[.)])\s+\*\*[^*\n]{1,40}?(?::\*\*|\*\*\s*[:—–-])')
EMOJI = re.compile('[\U0001F300-\U0001FAFF☀-➿⭐✅❌]')
ARROW = re.compile(r'(?:→|⇒|(?<![-<])->(?!>))[^→⇒\n]{1,40}(?:→|⇒|(?<![-<])->(?!>))')
DASH = re.compile(r'—|\s–\s|\s--\s')
SMALL_WORDS = {'a', 'an', 'the', 'and', 'or', 'but', 'for', 'nor', 'of', 'in', 'on', 'at', 'to', 'by', 'with', 'from', 'as', 'vs'}
ABBREVIATIONS = re.compile(r'\b(?:e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|St|No|approx|cf)\.', I)
SENTENCE_SPLIT = re.compile(r'(?<=[.!?])["\')\]”’]*\s+(?=["\'(\[“‘]?[A-Z0-9])')
WORD = re.compile(r"[A-Za-z0-9][\w'’-]*")
MAX_SHOWN = 12


def prepare(text):
    """Return (raw, prose) line lists with fenced code blanked, keeping line numbers."""
    raw, prose, fence = [], [], None
    for line in text.splitlines():
        marker = re.match(r'\s*(`{3,}|~{3,})', line)
        if fence:
            if marker and marker[1][0] == fence[0] and len(marker[1]) >= len(fence): fence = None
            raw.append(''); prose.append(''); continue
        if marker:
            fence = marker[1]; raw.append(''); prose.append(''); continue
        raw.append(line)
        clean = re.sub(r'`[^`\n]*`', ' ', line)
        clean = re.sub(r'\]\([^)\s]*\)', ']', clean)
        prose.append(re.sub(r'<?https?://\S+', ' ', clean))
    return raw, prose


def kind(line):
    stripped = line.strip()
    if not stripped: return 'blank'
    if stripped.startswith('#'): return 'heading'
    if stripped.startswith('|'): return 'table'
    if re.match(r'(?:[-*+]|\d+[.)])\s', stripped): return 'list'
    return 'prose'


def paragraphs(prose):
    """Prose paragraphs as (first line number, text); headings, lists and tables end a paragraph."""
    found, current, start = [], [], 0
    for number, line in enumerate(prose, 1):
        if kind(line) == 'prose':
            if not current: start = number
            current.append(line.strip().lstrip('> ').strip())
        elif current:
            found.append((start, ' '.join(current))); current = []
    if current: found.append((start, ' '.join(current)))
    return found


def sentences(text):
    protected = ABBREVIATIONS.sub(lambda m: m[0].replace('.', '\0'), text)
    return [s.replace('\0', '.') for s in SENTENCE_SPLIT.split(protected) if WORD.search(s)]


def snippet(line, start, end):
    left, right = max(0, start - 20), min(len(line), end + 20)
    text = line[left:right].strip()
    return ('...' if left else '') + text + ('...' if right < len(line) else '')


def spread(values):
    mean = statistics.mean(values)
    return mean, (statistics.pstdev(values) / mean if mean else 0)


def scan(text):
    raw, prose = prepare(text)
    flags = {}

    def add(category, number, message):
        flags.setdefault(category, []).append((number, message))

    # One flag per check and line; a match overlapping an earlier check's flag on the same line is skipped.
    taken = {}
    for category, label, pattern in CHECKS:
        source = raw if category == RESIDUE else prose
        for number, line in enumerate(source, 1):
            spans, shown = taken.setdefault(number, []), False
            for match in pattern.finditer(line):
                if any(match.start() < end and start < match.end() for start, end in spans): continue
                spans.append(match.span())
                if not shown: add(category, number, f'{label}: "{snippet(line, match.start(), match.end())}"')
                shown = True

    stock = {}
    for number, line in enumerate(prose, 1):
        for match in STOCK_RE.finditer(line):
            name = STOCK_NAMES[int(match.lastgroup[1:])]
            stock.setdefault(name, []).append(number)

    labels = [n for n, line in enumerate(prose, 1) if BOLD_LABEL.match(line)]
    if len(labels) >= 3:
        add(FORMATTING, labels[0], f'{len(labels)} bullets open with a bold label (lines {", ".join(map(str, labels[:8]))})')
    for number, line in enumerate(prose, 1):
        line_kind = kind(line)
        if line_kind in {'heading', 'list'} and EMOJI.search(line):
            add(FORMATTING, number, f'emoji in a {line_kind}: "{line.strip()[:60]}"')
        if line_kind == 'heading':
            words = WORD.findall(line.lstrip('#'))
            significant = [w for w in words[1:] if w.lower() not in SMALL_WORDS]
            if len(words) >= 4 and len(significant) >= 3 and all(w[0].isupper() for w in significant):
                add(FORMATTING, number, f'Title Case heading: "{line.strip()[:60]}"')
        match = ARROW.search(line) if line_kind in {'prose', 'list'} else None
        if match: add(FORMATTING, number, f'arrows as shorthand for a process: "{snippet(line, match.start(), match.end())}"')

    paras = paragraphs(prose)
    words = sum(len(WORD.findall(line)) for line in prose)
    dashes = sum(len(DASH.findall(line)) for line in prose)
    lengths = [len(WORD.findall(s)) for _, text in paras for s in sentences(text)]
    stats = {'words': words, 'sentences': len(lengths), 'dashes': dashes}
    if words and dashes >= 3 and dashes * 1000 / words >= 5:
        add(RHYTHM, 0, f'{dashes} em or spaced en dashes ({dashes * 1000 / words:.1f} per 1,000 words); '
                       'in conversational writing, change most to commas, colons, parentheses or full stops')
    for start, text in paras:
        count = len(DASH.findall(text))
        if count >= 3: add(RHYTHM, start, f'{count} dashes in one paragraph')
    if len(lengths) >= 8:
        mean, variation = spread(lengths)
        short = sum(n <= 8 for n in lengths) / len(lengths)
        stats.update(mean=mean, variation=variation, short=short)
        if variation < 0.4 or (mean >= 20 and short < 0.1):
            add(RHYTHM, 0, f'sentence lengths are uniform (mean {mean:.0f} words, variation {variation:.2f}, '
                           f'{short:.0%} of sentences under 9 words); vary length where the meaning allows')
    para_lengths = [len(WORD.findall(text)) for _, text in paras]
    if len(para_lengths) >= 5 and spread(para_lengths)[1] < 0.25:
        add(RHYTHM, paras[0][0], f'{len(para_lengths)} prose paragraphs of nearly equal length (mean {statistics.mean(para_lengths):.0f} words)')
    openers = {}
    for start, text in paras:
        for s in sentences(text):
            first = ' '.join(w.lower() for w in WORD.findall(s)[:2])
            if first: openers.setdefault(first, []).append(start)
    for opener, lines in openers.items():
        if len(lines) >= 3 and len(lines) >= len(lengths) / 6:
            add(RHYTHM, lines[0], f'{len(lines)} sentences open with "{opener}"')
    return flags, stock, stats


def report(name, text):
    flags, stock, stats = scan(text)
    out = [f'scan_prose: {name} ({stats["words"]} words, {stats["sentences"]} prose sentences)']
    order = [RESIDUE, EDGES, SHAPES, FILLER, TRANSITIONS, FORMATTING, RHYTHM]
    for category in order:
        items = flags.get(category, [])
        if not items: continue
        out.append(f'\n{category} ({len(items)})')
        for number, message in sorted(items)[:MAX_SHOWN]:
            out.append(f'  {"L" + str(number) if number else "--":>5}  {message}')
        if len(items) > MAX_SHOWN: out.append(f'         ... and {len(items) - MAX_SHOWN} more')
    if stock:
        total = sum(map(len, stock.values()))
        out.append(f'\n{VOCABULARY} ({total})')
        for word, lines in sorted(stock.items(), key=lambda item: (-len(item[1]), item[0])):
            out.append(f'         {word} x{len(lines)} (L{", L".join(map(str, lines[:6]))}{", ..." if len(lines) > 6 else ""})')
    if 'mean' in stats:
        out.append(f'\nSentence length: mean {stats["mean"]:.1f} words, variation {stats["variation"]:.2f}, '
                   f'{stats["short"]:.0%} under 9 words.')
    count = sum(map(len, flags.values())) + sum(map(len, stock.values()))
    out.append(f'\n{count} candidate flag(s). Confirm each by reading; a clean scan does not mean good writing.'
               if count else '\nNo candidate patterns found. Still read for missing specifics, repetition and structure.')
    return '\n'.join(out)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('files', nargs='*', type=Path)
    args = parser.parse_args()
    if not args.files:
        print(report('stdin', sys.stdin.read()))
        return
    for index, path in enumerate(args.files):
        if not path.is_file(): raise SystemExit(f'scan_prose: no such file: {path}')
        if index: print('\n' + '=' * 60 + '\n')
        print(report(str(path), path.read_text(encoding='utf-8', errors='replace')))


if __name__ == '__main__':
    main()
