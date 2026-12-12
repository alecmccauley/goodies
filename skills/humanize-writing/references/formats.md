# Formats

Where each format leaks and what to do about it. Read the section for the piece in front of you; the review steps in [SKILL.md](../SKILL.md) still apply. A project's own template or style guide overrides anything here.

## Email

**Leaks:** "I hope this email finds you well", "I wanted to reach out to touch base regarding...", "Please don't hesitate to reach out", bold labels and headings in a five-line message, a summary of the email at the end of the email.

**Do:** put the ask or the news in the first sentence. Give the one detail the reader needs to act. Close with the next step or nothing.

> Before: "I hope this email finds you well! I wanted to reach out to touch base regarding the proposal and explore potential next steps."
>
> After: "Can we sign off on the proposal by Friday? The only open item is the Q1 pricing in section 3."

## Chat and Slack

**Leaks:** headings, bullets and bold in a two-paragraph reply; em dashes in every second clause; "Great question!"; offering three options when one was asked for.

**Do:** write the way you would say it. One or two short paragraphs. A list only for steps someone will follow.

## PR descriptions and commit messages

**Leaks:** "This PR introduces a comprehensive refactor that significantly improves...", a "Key changes" list of bold-labelled bullets that restate file names, "Benefits" and "Summary" sections, "This ensures robust error handling", test claims for checks that were not run.

**Do:** say what changed and why, in the reader's terms. List the checks actually run with their results, what was not verified, and anything the reviewer must decide. The diff shows the files; the description explains the intent. Where the repository defines a PR body format, follow it.

> Before: "This PR introduces a robust new caching layer, significantly enhancing performance and ensuring a seamless user experience."
>
> After: "Caches the pricing lookup for five minutes. The checkout page made the same request 14 times per load; it now makes one. Unit tests pass; I haven't measured page load in staging."

## Technical documentation, READMEs and runbooks

**Leaks:** a "Why X matters" preamble before the instructions, marketing adjectives ("powerful", "seamless", "robust"), an overview that repeats the headings below it, a closing "Conclusion" section.

**Do:** start with what the thing is and the first command or decision. Keep consistent terminology, accurate hedges and passives that leave out an irrelevant actor; these are correct in technical writing, and absolute rules against them do harm here. Edit with care not to change facts, flags or version numbers.

## Status updates and project notes

**Leaks:** "Significant progress has been made", "The team continues to work diligently", every update shaped Accomplishments / Challenges / Next steps whether or not there is anything under each, optimism laid over a slip.

**Do:** say what changed, what comes next and what needs a decision. A delay says what is ready, what remains and the revised date.

## Proposals, client copy and marketing

**Leaks:** brochure vocabulary ("unlock", "empower", "all-in-one"), grandiose stakes, superlatives without numbers, invented testimonials or results, a "Why choose us" triplet.

**Do:** state the problem in terms the reader recognises, recommend a checkable first result and describe the actual scope. Every number, client name and outcome must come from the task's material. Where a house voice guide or project style guide applies, it governs tone and wording.

## Product UI & microcopy

**Leaks:** marketing headlines where a screen title belongs ("Empower your workflow", "Supercharge your productivity"), generic button labels ("Submit", "Get started", "Learn more", "Click here"), Title Case on headings and buttons, errors that blame the user or hide the cause ("Invalid input.", "Oops! Something went wrong.", "You entered an invalid email."), helper text that repeats its label ("Email: enter your email address"), empty states filled with hype ("Nothing here yet! Your journey starts now."), and exclamation marks or emoji on routine confirmations.

**Do:** use sentence case for headings, buttons, tabs and labels. Name the outcome on actions ("Save changes", "Approve the scope", "Send invoice"). Write errors in the present tense, blame-free, and say what to do next ("This address looks incomplete. Add the street and postal code."). Helper text adds something the label does not, such as a format, a limit or why the field is asked for. An empty state says what will appear there and offers the first action. Placeholder and sample data must be obviously fictional and must not invent customers, metrics or testimonials. Follow [mccauley-studios-voice](../../mccauley-studios-voice/SKILL.md) or the project's own voice guide for tone and wording. `scan_prose.py` looks for patterns across paragraphs, so it misses most problems in short UI strings; review labels, errors and empty states by reading each screen.

> Before: "Unlock seamless team collaboration!" / [Get Started] / "Invalid input." / "No data available. Start your journey today!"
>
> After: "Shared projects" / [Create project] / "Enter an email address, like name@example.com." / "No projects yet. Create one to invite your team."

## Blog posts and essays

**Leaks:** throat-clearing introductions, tacked-on conclusions, numbered sections of equal length, "In this article, we'll explore", a moral at the end.

**Do:** start at the first real claim and stop at the last one. Take a position where the author has one. Give a hard point more room than an easy one.

## LinkedIn and social posts

**Leaks:** question hooks, a line break after every sentence ("broetry"), "I'm thrilled to announce", numbered lessons, an emoji on every bullet, a balanced take with no position, "What do you think? Let me know in the comments!"

**Do:** open on a specific moment or a plain claim. Include one detail only the author could know. End on a concrete point or a candid aside. Short paragraphs are fine; one sentence per line is the tell.

## Personal and relational writing

Apologies, feedback, thank-you notes, cover letters, condolences, a note to a board member. Readers judge care here as much as content, and the trust penalty for suspected AI is steepest: the same apology reads as "thoughtful" when believed human and "insincere" when believed generated.

**Do:** use the author's own words wherever possible. Help with structure and clarity, then hand it back for the author to make their own. Never invent shared memories, feelings or specifics. Suggest the author writes these themselves when the stakes are personal.

## Academic and scientific writing

**Leaks:** "delves into", "underscores", "sheds light on", "a comprehensive analysis", "plays a crucial role", "pivotal", "meticulous", "commendable" in reviews; generic statements of significance in the final sentence of an abstract.

**Do:** keep the discipline's conventions (passive methods, explicit hedging, repeated technical terms). Make each hedge name its limit (sample, measurement, design). Replace "significant" with the statistic or with "large", "important" or "notable" according to what is meant; in many fields "significant" means statistical significance.

## Fiction and description

**Leaks:** tapestry, palpable, camaraderie, amidst, "a testament to", "a symphony of", sensory words applied to abstractions, every character speaking in the same polished register, tidy emotional resolution.

**Do:** concrete, particular detail; characters who sound different from each other; endings that don't explain themselves.

## Code comments

**Leaks:** narrative comments that restate the code ("// Loop through the users"), comments describing what changed in this edit, decorative section banners.

**Do:** comment why, not what: the constraint, the non-obvious decision, the bug the line prevents. Match the comment density of the surrounding code.
