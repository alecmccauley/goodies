---
name: humanize-writing
description: "Review and revise prose so it reads as written by a person with something to say: remove AI-writing patterns (stock vocabulary, \"not X but Y\" contrasts, reflexive lists of three, scene-setting openings, recap endings, inflated significance, decorative formatting), restore specifics and check facts. Use when drafting or editing anything people will read, such as docs, READMEs, PR descriptions, Notion updates, emails, proposals, reports and posts, and whenever someone asks to humanize, de-slop, tighten or edit text or says it sounds like AI or ChatGPT, even if they don't name this skill. Not for code itself."
---

# Humanize writing

**Inputs:** the text to review, or the material to draft from (facts, numbers, names, decisions); its audience and format; any voice guide or writing samples that apply.

**Outputs:** revised text that passes the checks below, a short note of what changed, and every gap the author must fill marked `[NEED: ...]` instead of invented.

## What readers notice

People who use language models heavily spot generated articles about nine times in ten, and they keep that accuracy on text run through commercial "humanizer" tools. They read the shape of the writing and what it leaves out: sentences that stage an insight, paragraphs that all share one shape, a summary at the end of every section, significance attached to ordinary facts, and no names or numbers. Single words matter less, and word lists go stale within a model generation as vendors suppress them. Once a reader suspects generated text, they discount the rest of the page, whatever its quality.

The fix is to restore the decisions a writer makes: what this reader needs, which facts carry the point, what to leave out, where to spend words and what the writer actually thinks. The durable test for any sentence is whether it could appear unchanged in a thousand other documents. If it could, anchor it to a name, a number, a decision or something observed, or delete it.

## Ground rules

- **Invent nothing.** Never add a name, number, date, quote, citation, anecdote or sensory detail to make text feel real. Fabricated specifics are worse than vague ones because they turn weak prose into misinformation. Mark the gap, for example `[NEED: Q3 churn figure]`, and leave it for the author.
- **Don't fake a human.** No planted typos, slang, forced contractions or random fragments. They fool only inexperienced readers and make the writing worse. Contractions and fragments are fine where the voice already uses them.
- **Edit for the reader, never for a detector.** Detectors misjudge non-native writers and constrained genres, and text tuned to a classifier is rarely better to read.
- **Judge clusters.** One em dash, one "crucial" or one list of three proves nothing. Act when patterns pile up or a construction repeats.
- **Respect the genre.** Legal and technical writing repeats terms on purpose, uses the passive where the actor doesn't matter and keeps hedges that carry real uncertainty. Reference docs need headings. Leave these alone.
- **Keep the meaning.** Preserve facts, scope words ("most", "usually", "in this sample"), technical terms and the author's stance. A tighter sentence that claims more than the original is a wrong edit.
- **One careful pass, then check.** Repeated "make it sound more human" passes compound model habits: precise terms drift into generic synonyms and arguments collapse into templates. Revise once with the steps below, verify, and stop.
- **House voice wins.** Where a voice guide applies (a house voice guide such as [mccauley-studios-voice](../mccauley-studios-voice/SKILL.md), the project's style guide or the author's own samples), follow it for voice, spelling and register. This skill removes patterns and fixes structure inside that voice.

## Drafting

Prevention is cheaper than repair. When you are writing rather than editing:

1. Write one private sentence first: who is speaking, to whom, and what the reader should know or do afterwards.
2. Gather the specifics before the prose: names, numbers, dates, decisions, what was observed. If a point has none, ask, mark `[NEED: ...]` or drop the point.
3. Put the main point first and stop when it is made.
4. Write prose paragraphs. Use a list only for items that are genuinely parallel or sequential.
5. When a literal phrase is available, use it.
6. Review your own draft with the steps below. For a message under about 100 words, a read against the sentence and word passes is enough.

## Review

Work in this order. Facts come first because polishing an invented fact makes it harder to catch. Structure comes before words because cutting a paragraph removes its word problems too.

### 1. Situation

Name the audience, the format and the purpose. Read [formats](references/formats.md) for the one at hand: email, chat, PR description, docs, UI and product copy, status update, proposal, essay, social post or personal writing.

### 2. Facts

Find every name, number, date, quote, citation, product, cause and comparison. Each must trace to the input, a source you checked or something the author knows. Remove the rest or mark it `[NEED: source]`. Replace vague authorities ("experts say", "studies show", "many teams") with the actual source, or cut the claim. Check that dates, sequence and terms stay consistent across the piece. Quotes must be the speaker's own words; a set of quoted people who all sound alike is a sign the quotes were written, not recorded.

### 3. Structure

These edits pay off most.

- **Opening.** Delete a first paragraph that sets the stage ("In today's...", "As X continues to evolve", "In this post we'll explore"). Start at the first real claim, problem, finding or decision. Check what was lost; usually nothing.
- **Ending.** Delete a closing paragraph that summarises, moralises or lands on optimism ("Ultimately, by embracing...", "In short..."). End on the last concrete point, the decision needed or the open question. Remove section-level recaps too.
- **Chat residue.** Delete "Great question", "Certainly!", "I hope this helps", "Let me know if you'd like...", "Here's a revised version", "Let's break this down", and leaked placeholders or citation markup such as `[Your Name]`, `turn0search0`, `oaicite` or `utm_source=chatgpt.com`.
- **Repetition.** Give each paragraph one job. If two paragraphs reduce to the same sentence, merge them. Delete sentences that restate the one before or only say it was important.
- **Proportion.** Spend words where the difficulty is. A minor point gets a sentence; a hard qualification can take a paragraph. Not every objection needs an equal rebuttal and not every section needs three bullets.
- **Paragraph shape.** Break runs of identical architecture (topic sentence, elaboration, one-line takeaway) and runs of paragraphs of the same length.
- **Formatting.** Headings are for navigation, lists for parallel or sequential items, prose for argument. Remove a bold label on every bullet, bold scattered through sentences, headings in a short message, Title Case headings where the house uses sentence case, and emoji used as bullets or heading decoration.
- **Writing about the writing.** Delete sentences about the document instead of its subject ("What this changes is worth being precise about", "Let me explain why").

### 4. Sentences

Rewrite constructions that perform an insight as plain claims. These shapes outlast any word list, and swapping their punctuation leaves them intact.

| Pattern | Example | Fix |
| --- | --- | --- |
| Negative parallelism | "It's not a tool, it's a mindset." / "Not just faster, but smarter." | Say what the thing does: "Teams that adopted it dropped the weekly sync." |
| Contrast with an idea nobody raised | "This is a design decision, not an accident." | Drop the rejected alternative. |
| Stacked negation to a reveal | "Not a bug. Not a feature. A design flaw." | "It's a design flaw: the queue never drains." |
| Reflexive triplet | "fast, reliable, and scalable" | Keep the items that do work, often one. |
| Self-answered question | "The result? Chaos." | "The release slipped two weeks." |
| Throat-clearing pivot | "Here's the thing:", "The reality is", "Let's be clear" | Delete it and start with the claim. |
| Colon or dash reveal | "And the catch: nobody owns it." | "Nobody owns it." |
| Trailing significance clause | "...drew 10,000 visitors, highlighting its growing importance." | Give the evidence ("up from 4,000 in 2022") or end the sentence. |
| "Serves as", "stands as" | "The building serves as a reminder of..." | Use "is", or say what it does. |
| Self-applause | "And that matters." / "That's the whole point." | Delete. |
| Staccato drama | "He shipped it. Alone. In a weekend." | One sentence. |
| False range | "from small startups to global enterprises" | Name who actually. |
| Announce, then deliver | "Two things stand out." / "The first wall is... The second wall is..." | State them, or use a real list. |
| Empty analogy | "Less a hammer, more a scalpel." / "It's the Excel of agents." | Describe what it does. |

**Rhythm.** Vary sentence length because the thought varies. Let a qualification run long; give the turn a short sentence. Mechanical alternation of long and short is its own template. Where a paragraph's cadence goes flat when read aloud, restructure it around what needs emphasis.

**Transitions.** Delete "Moreover", "Furthermore", "Additionally", "Notably" and "Overall" where the order of sentences already shows the relationship. Keep a connective when the logic needs it ("but", "so", "because").

### 5. Words and tone

- **Stock vocabulary.** Replace it with the actor, action, mechanism or number it stands in for. A synonym swap leaves the problem in place; if no concrete version exists, question the sentence. Frequent offenders: delve, leverage, harness, foster, underscore, showcase, streamline, elevate, unlock, empower, navigate, robust, seamless, crucial, pivotal, comprehensive, holistic, meticulous, intricate, vibrant, tapestry, realm, landscape, testament, paradigm, synergy, game-changer. Recent model favourites: load-bearing, quietly, genuinely, crisp, surface as a verb, "full stop", "worth noting". The [pattern catalogue](references/patterns.md) has the fuller list with plain alternatives.
- **Filler.** Delete "It's important to note that", "It's worth noting", "In essence", "At its core", "When it comes to", "plays a crucial role in".
- **One name per thing.** Synonym cycling (dashboard, interface, portal, hub) makes readers wonder whether these are four things.
- **Hedges.** Name the real source of uncertainty once ("the sample excluded contractors") and drop stacked modals ("may potentially help"). Keep hedges the evidence calls for.
- **Tone.** State the evaluation the evidence supports. Remove sycophancy, brochure enthusiasm ("an all-in-one solution that unlocks..."), grandiose stakes ("will reshape everything"), adverbs that inflate ordinary actions ("quietly orchestrating"), both-sidesing without a position and defences against objections nobody raised. Neutral is right for reference material; cheerful framing of a failure is not.
- **Coined labels.** A new term ("the supervision paradox") needs a definition, or replace it with a plain description.
- **Punctuation.** In conversational writing, more than about one em dash per paragraph reads as generated; change most to commas, colons, parentheses or full stops. Generated text uses a narrow range of punctuation, so semicolons, parentheses and direct quotation are welcome where they help. Follow the house style for quotes and dashes.
- **Over-explanation.** Don't define terms the reader knows or spell out implications they can see.

### 6. Check

1. For anything over about 150 words, run the scanner: `python3 <this skill's directory>/scripts/scan_prose.py <file>`, or pipe the text on stdin. It lists candidate patterns by line and reports sentence-length spread. Treat each flag as a place to look: fix what reading confirms and leave legitimate uses alone. A clean scan does not mean good writing, because the scanner cannot see missing specifics, repeated ideas or weak structure.
2. Read it as if speaking to a colleague on a call. Fix anything you wouldn't say.
3. Ask of each paragraph's key sentence whether it could appear unchanged in a thousand other documents.
4. Compare with the original: same facts, same scope, hedges kept where the evidence warrants them, nothing invented, every author gap marked.
5. Stop.

## Reporting

For an edit, return the revised text first. Then add a short note: the main patterns removed (grouped, not line by line), facts that need a source, and each `[NEED: ...]` the author should fill. Skip the note for a short message unless asked.

For a review without edits, list findings with the highest impact first: quote the span, name the pattern and give a rewrite. Group repeats ("five trailing -ing clauses, lines 3 to 40") instead of listing each.

Don't call the result "human" or "undetectable", and don't present detector scores as a measure of quality.

## Examples

**Generic strategy prose.** Before:

> In today's rapidly evolving business landscape, organisations must navigate a multitude of challenges. By embracing innovative solutions, fostering cross-functional collaboration and leveraging data-driven insights, businesses can enhance efficiency, improve decision-making and achieve sustainable success.

After, using facts from the author's notes:

> Sales, finance and operations each kept their own forecast. By Thursday the planning meeting had become an argument about which spreadsheet was current. The fix is mundane: one owner, one definition of revenue, one cut-off time.

Without those notes, the right output is a question: `[NEED: the problem this addresses, for whom, and the result]`. Writing a plausible scene instead would be invention.

**Stacked hedges.** Before: "It is important to note that these findings may potentially suggest that remote work could perhaps have a positive impact on productivity." After: "Productivity was higher in this sample, but the study does not isolate remote work as the cause; team composition and self-selection could explain part of the difference." The revision is more cautious than the original, and each caveat now names a real limit.

**Staged contrast in a PR description.** Before: "This isn't just a deployment tool. It's a whole new way of thinking about releases. And that matters." After, using what the diff does: "Deploys now run from the reviewed commit and roll back when the health check fails."

## Briefing another writer

When you hand writing to a subagent or another model, give it material instead of adjectives; "make it engaging" or "punchy" pulls toward sales copy. Fill in:

```text
Audience: [who reads this, what they already know, what they should decide or do].
Material: [notes, numbers, names, dates, quotes, the decision and why].
Use only the specifics above. If something is missing, write [NEED: ...] and do not invent it.
Voice: [the voice guide, or 2-3 paragraphs of the author's writing to match for rhythm and word choice, not content].
Format: [channel and length]. Main point first, one idea per paragraph, prose over bullets unless items are parallel. When a literal phrase is available, use it.
Avoid: "not X but Y" contrasts; lists of three where the third item adds nothing; questions you answer yourself; trailing "-ing" clauses claiming significance; scene-setting openings; closing summaries or morals; bold labels on bullets; [the patterns this writer's drafts actually show].
After drafting, list the sentences that could appear in any other document, and revise them.
```

Review the result with this skill. Don't send it back to the same model to "humanize" again.

## References

- [Pattern catalogue](references/patterns.md): each pattern with an example, a fix and the strength of the evidence, plus what backfires. Read it for long or high-stakes pieces, or when unsure whether something is a pattern or legitimate style.
- [Formats](references/formats.md): where each format leaks and what to do about it.
- `scripts/scan_prose.py`: the pattern scanner, standard library only.
