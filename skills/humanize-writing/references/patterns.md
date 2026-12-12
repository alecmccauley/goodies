# Pattern catalogue

The patterns that make prose read as generated, with an example, a fix and the strength of the evidence. Examples are illustrative unless a source is named. Use it with the review steps in [SKILL.md](../SKILL.md).

Contents: [how to read this](#how-to-read-this) · [residue](#chat-residue-and-artefacts) · [openings and endings](#openings-and-endings) · [sentence shapes](#sentence-shapes) · [paragraphs and documents](#paragraphs-and-documents) · [formatting and punctuation](#formatting-and-punctuation) · [vocabulary](#vocabulary) · [tone](#tone) · [content and evidence](#content-and-evidence) · [what backfires](#what-backfires) · [weak cues](#weak-cues) · [sources](#sources)

## How to read this

| Rating | Meaning |
| --- | --- |
| **Conclusive** | Only a chatbot produces it. One instance settles it. |
| **Strong** | Measured against human text in a corpus or controlled study. |
| **Moderate** | Curated by experienced editors (mainly Wikipedia's AI Cleanup project) or used successfully by expert human readers, without per-pattern frequency data. |
| **Weak** | Practitioner observation without counts. Act only in combination. |

Three facts frame every entry:

- **Clusters, not single marks.** A word, an em dash or a list of three is harmless alone. A generic opening followed by parallel 25-word sentences, three-item lists, "Moreover", no particulars and a cheerful recap is the pattern readers recognise.
- **Shapes outlast words.** Vocabulary tells fade within about a model generation once they are publicised ("delve" fell sharply after early 2024 while "significant" kept rising). Sentence and paragraph shapes persist because they do a job for the model: they perform emphasis or insight so the content doesn't have to.
- **Defects first.** Repetition, generic claims, unsupported specifics, fabricated quotes, factual inconsistency and bloated explanation are worth fixing whoever wrote them. They come before any stylistic cue.

## Chat residue and artefacts

| Pattern | Example | Fix | Evidence |
| --- | --- | --- | --- |
| Assistant framing | "Certainly! Below is a revised version of your email." / "I hope this helps!" / "Let me know if you'd like me to adjust anything." | Delete. Start with the content. | **Conclusive** |
| Self-reference | "As an AI language model...", knowledge-cutoff notes | Delete. | **Conclusive** |
| Sycophantic opener | "Great question! You're absolutely right to think about this." | Delete. | **Moderate**; documented cause in preference tuning (OpenAI rolled back an over-validating GPT-4o update in April 2025) |
| Leaked markup and placeholders | `turn0search0`, `oaicite`, `[cite: 1]`, `contentReference`, `[span_1]`, `utm_source=chatgpt.com`, "[Your Name]", "[Company]" | Remove the markup; fill or flag the placeholder. | **Conclusive** |
| Meta-commentary | "In this post, we'll explore...", "Let's dive in.", "Let's break this down step by step." | Delete. Begin at the first claim. | **Moderate** |

## Openings and endings

| Pattern | Example | Fix | Evidence |
| --- | --- | --- | --- |
| Scene-setting opener | "In today's fast-paced digital landscape...", "As we navigate the complexities of...", "In the ever-evolving realm of..." | Cut the paragraph; begin with the problem, finding, claim, question or decision. Amateur pieces improve most of the time when the first paragraph goes. | **Moderate**; expert readers cite generic introductions |
| Engagement hook | "Are you struggling to stay productive while working from home?" | Open on a specific moment or a plain claim. | **Moderate**; the most common AI hook in LinkedIn analyses |
| Recap ending | "In conclusion, by embracing these strategies, organisations can unlock a brighter future." | End on the last concrete point, the unresolved implication or the decision. | **Moderate, rising**; expert readers flag vague upbeat conclusions |
| Recaps at every level ("fractal summaries") | Each section ends with a one-line summary of itself; the piece ends with a summary of the summaries. | Delete section recaps; trust the reader. | **Moderate** |
| Closing labels | "Overall,", "In summary,", "In short:", "Bottom line:", "Ultimately,", "At the end of the day," | Delete the label and usually the sentence. | **Moderate**; "overall" is a measured ChatGPT marker |
| Templated challenges section | "Despite these challenges, the initiative continues to thrive." | State the actual problem and its status, or leave it out. | **Moderate** |
| Engagement closer | "What do you think? Let me know in the comments!" | End on a concrete point or a candid aside. | **Moderate** |

## Sentence shapes

The strongest structural signals. Changing the punctuation keeps the shape: "It's not a feature; it's a philosophy" is still a negation contrast. The fix is a plain claim.

| Pattern | Example | Fix | Evidence |
| --- | --- | --- | --- |
| Negative parallelism | "It's not X, it's Y." / "Not just X, but Y." / "This isn't a tool. It's a paradigm shift." | Say what the thing is or does. Negation makes the reader process the rejected idea first. | **Moderate, persistent**; called the most recognisable and hardest-to-train-out tic (The Atlantic, 2026); OpenAI is working on it |
| Unprompted "X, not Y" | "This is about trust, not technology." | Drop the alternative nobody raised. | **Moderate**; named in OpenAI's prompt guidance |
| Stacked negation to a reveal | "Not a bug. Not a feature. A fundamental design flaw." | "It's a design flaw: ..." | **Weak** |
| Reflexive triplet | "innovative, transformative, and groundbreaking" | Keep the items that do work. Several triplets in a row is the stronger signal. A three-part list is fine when the three items are substantively parallel. | **Moderate** |
| Self-answered question | "The result? Devastating." / "Why does this matter? Because..." | Make it a statement. | **Weak, fading** |
| Throat-clearing pivot | "Here's the thing about AI adoption.", "The reality is...", "Let's be clear:", "Make no mistake:" | Delete; start with the claim. | **Weak** |
| Colon or dash reveal | "And the trap is: nobody owns the outcome." / "The kicker? It's free." | State it directly. | **Weak**; community reports about 2026 Claude output |
| Staccato punchlines | "He published this. Openly. In a book. As a priest." | Join into one sentence unless the register is genuinely dramatic. | **Weak and disputed**; rising in social writing, rarer in news-style output |
| Self-applause | "And that matters." / "That's the whole point." / "This is huge." | Delete. Cheap to fix and common. | **Weak** |
| Trailing "-ing" significance | "The festival draws 10,000 visitors, highlighting the town's growing cultural importance." | Replace with evidence or end the sentence. | **Strong**; instruction-tuned models use present participial clauses at 2 to 5 times the human rate (GPT-4o 5.3x) |
| "Serves as", "stands as", "acts as" | "The building serves as a reminder of the city's heritage." | "Is", or what it actually does. | **Moderate** |
| False range | "From intimate gatherings to global movements." | Name the real span, or drop it. | **Moderate, fading** |
| Announce, then answer | "Two constraints shape the design." | State the constraints. | **Weak, new** |
| List disguised as paragraphs | "The first wall is... The second wall is... The third wall is..." | Use a real list, or write an argument that connects them. | **Weak, rising** |
| Empty metaphor pairs and "X of Y" | "Less a hammer, more a scalpel." / "It's the Excel of AI agents." | Describe what it does. | **Weak** |
| Uniform rhythm | Five consecutive 22 to 28-word sentences, each with two balanced clauses. | Rebuild around emphasis: long where qualification needs room, short for the turn. Don't split every second sentence mechanically. | **Strong**; 2025 models wrote sentences 15 to 30% longer than journalists, with far fewer short sentences and lower syntactic diversity |

## Paragraphs and documents

| Pattern | Example | Fix | Evidence |
| --- | --- | --- | --- |
| Semantic repetition | "The delay affected delivery times. As a result, customers experienced slower deliveries." | State it once; keep a later sentence only if it adds evidence, contrast or consequence. | **Moderate**; expert readers cite over-explanation |
| One point restated many ways | Consecutive paragraphs that each say "adoption depends on trust" in new words. | Merge. | **Weak** |
| Uniform paragraph architecture | Every paragraph runs topic sentence, elaboration, one-line takeaway; all paragraphs the same length. | Let paragraph length follow content. Allow asymmetry. | **Strong** at sentence level; paragraph uniformity unmeasured |
| Symmetrical sections | **Benefit:** / **Challenge:** / **Solution:** repeated six times. | Let information structure decide sections. | **Moderate** |
| Over-explanation | "A deadline, which refers to the date by which a task must be completed, is important because..." | Cut definitions the reader doesn't need. | **Moderate** |
| Writing about the document | "What that changes in the design is smaller than it might appear, and what it changes is worth being precise about." | Delete; say the thing. | **Weak, new** |
| Defending against nobody | "We are setting this out in full rather than quietly changing the recommendation." | Delete unless someone raised the objection. | **Weak, new** |
| Abrupt voice shifts | "Honestly, this part is a mess." followed by "Moreover, stakeholders should leverage synergistic frameworks." | Reconcile to one stance and audience. Often a sign of stitched or reprocessed text. | **Weak** |
| "We" leaking into personal writing | "We're now equipped to handle whatever comes next." in a one-person note. | Use the actual subject. | **Weak** |

## Formatting and punctuation

| Pattern | Example | Fix | Evidence |
| --- | --- | --- | --- |
| Bold label on every bullet | "**Scalability:** The system scales easily." | Drop the label, or make it a real term with new information after it. | **Moderate, fading**; Markdown habits alone identify which chatbot wrote a text 73% of the time |
| Headings and bullets in short pieces | A 200-word status update split into four headed sections of fragments. | Plain sentences. | **Moderate**; vendors acknowledge long, heavily formatted defaults |
| Scattered bold | Key phrases bolded throughout running prose. | Remove; bold only what a scanning reader must not miss. | **Moderate** |
| Title Case and emoji headings | "🚀 Key Benefits Of Our Approach" | Sentence case; no emoji unless the venue expects it. | **Moderate** |
| Question-word headers | "Where the market is stuck today" | A heading that names the content. | **Weak, new** |
| Unicode arrows for a process | "Input → Processing → Output" | A sentence, or a real numbered list. | **Weak, fading** |
| Em dash density | A Slack message where every second clause is set off by a spaced dash. | Change most to commas, colons, parentheses or full stops. Absence proves nothing and presence flags many human writers; act on density in casual writing only. | **Moderate and contested**; rates range from 0 (Llama) to 9.1 per 1,000 words (GPT-4.1) and survived explicit prohibition in some models |
| Narrow punctuation range | An 800-word piece built only from commas and full stops. | Use semicolons, parentheses and direct quotation where they serve. | **Strong but subtle** |
| Too-clean surface | Every list perfectly parallel, every parenthetical resolved, no fragments anywhere. | Restore the author's normal texture. Never add errors. | **Moderate**; expert readers treat flawless polish as a cue, novices the reverse |
| Curly quotes in plain-text fields | Typographic apostrophes in a form field or commit message. | Match the medium. Word processors also curl quotes, so this proves little. | **Weak** |

## Vocabulary

Replace a stock word with what it stands for: the actor, the action, the mechanism, the number. The alternatives below are for when a plain word is genuinely needed; a synonym swap alone leaves the pattern in place.

| Category | Words | Plainer options |
| --- | --- | --- |
| Abstract facilitation verbs | leverage, utilize, harness, facilitate, optimize, streamline, supercharge, underscore | use, help, improve, simplify, show |
| Hype verbs | elevate, empower, enable, redefine, revolutionize, unlock, unleash, transform, delve | lift, help, let, change, open, explore |
| Inflated nouns | tapestry, realm, landscape, testament, synergy, paradigm, underpinnings, journey | mix, area, field, proof, shift, basis |
| Generic adjectives | robust, seamless, pivotal, crucial, comprehensive, holistic, dynamic, multifaceted, meticulous, intricate, commendable, vibrant | strong, smooth, key, important, full, careful, detailed, lively |
| Formal transitions | furthermore, moreover, additionally, consequently, notably, thus, hence, thereby | also, so, but, because, or nothing |
| Brochure phrases | nestled, boasts, "a vibrant arts scene", "seamless experience", "all-in-one solution" | say what is there |
| Significance phrases | "stands as a testament", "plays a vital role", "a pivotal moment", "a rich tapestry of" | the actual effect, with evidence |
| Editorial filler | "it's important to note", "it's worth noting", "it goes without saying", "needless to say", "no discussion would be complete without" | delete |
| Corporate jargon | "driving cultural transformation", "unlocking human capital", "operational synergies", "future-proofing", "touch base", "circle back" | the specific directive |
| Hype labels | game-changer, paradigm shift, disruptive, next-level, cutting-edge | what changed, by how much |

By era, so you know what to expect from which model:

- **GPT-4 era (fading):** delve, underscore, showcase, meticulous, intricate, commendable, tapestry. "Delves" ran 28 times its projected rate in 2024 PubMed abstracts; "meticulous" was 35 times more likely in ICLR 2024 reviews. **Strong.**
- **Still rising:** crucial, pivotal and significant in place of "important". **Strong.**
- **GPT-4o and GPT-5:** align with, enhance, fostering, highlighting, emphasizing. **Moderate.**
- **Recent Claude models:** load-bearing, "full stop", "worth stating plainly", "carry the argument", quietly, genuinely, colon pivots. **Weak** (user reports without counts); check your own drafts for these first.
- **Fiction and description:** tapestry, camaraderie, palpable, amidst, "a testament to". GPT-4o used these at over 100 times the human rate. **Strong.**

Two cautions. Humans now say some of these words on their own ("delve" and "meticulous" rose in unscripted podcast speech after 2022), so one word never convicts. And a long banned-word list in a prompt does little; pick the ten or so that actually appear in your drafts.

Regional mismatch is part of this category: models default to American spelling and idiom ("touch base", "circle the wagons") and to generic metaphors (rockets, superheroes). Match the audience's spelling and the brand's register.

## Tone

| Pattern | Example | Fix | Evidence |
| --- | --- | --- | --- |
| Grandiose stakes | "This will fundamentally reshape how we think about everything." | State the actual effect and its size. | **Moderate, rising** |
| Brochure tone | "an all-in-one solution that unlocks unprecedented productivity for teams of any size" | What it does, for whom, measured how. | **Moderate** |
| Flattened evaluation | "While the outage presented challenges, it also offered valuable learning opportunities." | "The outage was avoidable. The same certificate warning had been ignored twice." | **Moderate** |
| Stacked hedges | "This approach may potentially help some teams see meaningful improvements." | One hedge that names the real uncertainty. Ordinary hedges are human habits; keep calibrated ones. | **Weak** |
| Both-sidesing without a position | "While there are pros and cons to both approaches..." | Take the position the evidence supports, or say what would decide it. | **Weak** |
| Inflating adverbs | "quietly orchestrating workflows", "genuinely transformative" | Delete the adverb. | **Weak** |
| Mannered figures | "Thursday tastes of almost-Friday." / "a dial worth turning" | When a literal phrase is available, use it. | **Weak** |
| Packaged vulnerability | "And yes, I'm openly in love with the platform model." | Delete, or say something with an actual cost. | **Weak, fading** |
| Neutral polish everywhere | Error-free prose with no point of view. | Add the author's real evaluation where the genre allows. | **Moderate** |

## Content and evidence

The hardest to edit away, because removing a staged sentence leaves the missing specifics missing. These need the author's material; never fill them by invention.

| Pattern | Example | Fix | Evidence |
| --- | --- | --- | --- |
| No names, numbers, dates or sources | "Many companies have seen significant improvements by adopting this approach." | Which companies, what improvement, measured how. Or `[NEED: ...]`. | **Strong**; 2025 models underuse proper names and "said" attribution compared with journalists |
| Vague authorities | "Experts argue...", "Industry reports suggest..." | Name the source or cut the claim. Ask: who says so, and how do they know? | **Moderate** |
| Generic, safe content | "Clear communication is the foundation of every successful team." | Replace with an observation specific to this case, or delete. Test: does the sentence survive swapping the topic? | **Moderate**; low originality was a primary cue for expert readers |
| Hollow causal analysis | "Its rapid adoption reflects the platform's commitment to innovation." | Give the evidence for the cause, or describe without explaining. | **Moderate** |
| Synonym cycling | "the dashboard... the interface... the portal... the analytics hub" | One name throughout. | **Moderate** |
| Invented labels | "the supervision paradox" | Define it or describe it plainly. | **Weak, rising** |
| Uniform, polished quotes | "This technology represents a transformative shift," Dr. X said, "empowering organisations to..." | Quote only recorded words, with the speaker's own phrasing, or paraphrase with attribution. | **Moderate**; expert readers found quotation style unusually telling |
| Generic names and honorifics | "Dr. Sarah Thompson, a leading industry expert" | Use a verified identity and role, or remove. | **Moderate** |
| Precision without provenance | "A 2024 Stanford study of 12,487 workers found a 37.2% increase..." | Verify, or remove. Specificity is good; untraceable specificity is a fabrication risk. | **Moderate**; models fabricate references while keeping a plausible scholarly surface (Agrawal et al., 2024) |
| Experience claimed but absent | A restaurant review with nothing that required being there. | Genuine observations, sequence and mixed judgement from the author; never invented ones. | **Moderate** in personal genres such as reviews and memoir; not a cue elsewhere |
| Fluent but incoherent | Paragraph 2 says the pilot began in May; paragraph 7 says it ended in April after six months. | Build a short fact sheet or timeline and check every reference against it. | **Moderate** |
| Over-long reasoning output | A simple summary delivered as every logical step, alternative and constraint. | Give the answer and the one or two reasons that matter. | **Weak**; typical of reasoning models used for plain writing |

## What backfires

- **Commercial humanizer tools.** They make text worse ("long battery life" became "an endurance capacity that remains notably elevated"; "at least 15,000 years" became "centuries") and detectors still flag the output, sometimes more often.
- **Repeated model rewriting.** Each refinement pass narrows vocabulary and turns arguments into templates ("semantic ablation"). One careful pass, then stop.
- **Absolute rule sets.** Blanket bans on hedges and the passive hurt technical writing and can change meaning (deleting "most" turns a claim about most teams into one about all). Embellishing rule sets overcorrect the other way, and chaining the two partly undoes the first.
- **Fixing the famous tell only.** Replacing the dash in "It's not a feature, it's a philosophy" with a semicolon keeps the contrast. Banning long sentences produces "Speed matters. Quality matters. Trust? Everything.", its own tic.
- **Fake informality.** Contractions, slang and planted typos sway inexperienced readers; the one expert fooled in the Russell study had trusted informality. Experts read structure and content.
- **Detector-evasion prompts.** Instructions such as "simulate high perplexity" or "write like a college student" lower some detector scores without making text better, and detection is the wrong target.
- **Adjective requests.** "Make it engaging" or "make it punchy" points a model at the sales-copy register these lists flag.
- **Advice that reproduces the tell.** Even published de-AI rewrites slip: "Remote management isn't about presence. It's about removing the thing people are stuck behind." Check your fixes with the same eye.

## Weak cues

Low confidence for any single document. Never act on one of these alone, and never use them to accuse anyone of using AI:

- one em dash, one "delve", one list of three
- perfect grammar, or the absence of slang
- a high readability score
- a detector percentage on its own

Detectors in 2023 flagged 61% of TOEFL essays by Chinese students as AI against 5% of essays by US eighth-graders; rule-bound genres such as patent claims sit on the same low-variance profile as model output. Stylistic conformity is not evidence of authorship.

## Sources

The research behind this catalogue, for maintainers updating it:

- Russell, Karpinska and Iyyer, expert human detection of AI text (ACL 2025): <https://arxiv.org/abs/2501.15654>
- Kobak et al., LLM vocabulary in biomedical abstracts (Science Advances, 2025): <https://arxiv.org/abs/2406.07016>
- Reinhart et al., grammatical and rhetorical differences in instruction-tuned models: <https://arxiv.org/abs/2410.16107>
- Liang et al., GPT detectors are biased against non-native English writers (Patterns, 2023): <https://arxiv.org/abs/2304.02819>
- Dugan et al., RAID detector robustness benchmark (ACL 2024): <https://arxiv.org/abs/2405.07940>
- Paech et al., Antislop: <https://arxiv.org/abs/2510.15061>
- Wikipedia, Signs of AI writing: <https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing>
- OpenAI, prompt guidance on writing style: <https://developers.openai.com/api/docs/guides/prompt-guidance.md>
- Anthropic, Claude prompting best practices: <https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices>
- Practitioner pattern directory (trend labels): <https://tropes.fyi/directory>
