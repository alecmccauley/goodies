# Prompt: a docked composer above the keyboard

I want our mobile app to handle the on-screen keyboard well everywhere people type. That means one shared message box (the "Composer"), pinned above the keyboard, for everything sent into a conversation, and one consistent way for forms to behave when the keyboard is up. Right now typing probably feels uneven: a box that jumps after the keyboard has already moved, a field hidden behind the keyboard, a sheet that lifts twice, a reply box that opens somewhere odd. The goal is for typing to feel calm and native on every screen.

Work out how our stack does each part (framework, navigation, keyboard library or platform APIs). I'm describing the pattern and how it should feel. The libraries are your call, but prefer what the project already uses, and tell me before adding a dependency or changing native code.

## 1. Look before you build

Before changing anything:

1. Find every place someone types: chat, comments, replies, notes, search, forms, settings, sign-in, anything in a sheet or modal.
2. Find every way the app currently copes with the keyboard: padding hacks, "avoiding" views, inset hooks, scroll-into-view helpers, layout animations, one-off fixes. There are usually two or three competing systems.
3. Sort each input into one of two kinds:
   - **Composer surfaces**: anything that *sends into a conversation* (a message, a comment, a reply, a reply to a thread or inbox message).
   - **Form surfaces**: anything with Save, Cancel or a single submit (edit a title, write notes, ask for changes, add an item, search).
4. Write that inventory up as a short plan: each surface, which kind it is, what handles its keyboard today, and what you'll change. Put the decisions that are mine to make as questions with your recommendation. Wait for my answers before building.

## 2. One keyboard layer

Build a single mechanism that every screen and sheet uses to make room for the keyboard. It should:

- **Follow the keyboard as it moves**, frame by frame, including while someone drags it down to dismiss it. Don't react after the keyboard has finished moving, and don't animate on your own schedule. If the platform offers keyboard frame updates off the main JS thread (or the equivalent), use them.
- **Lift by the overlap only.** The room you make is how much the keyboard actually covers *this* box, not the keyboard's full height. A sheet the system has already raised, a centred iPad sheet, a split-screen window or a floating keyboard must not be lifted twice or lifted for nothing. Measure the box's place in the window and subtract.
- **Never go below the resting room**: with the keyboard down, keep the space the home indicator or safe area needs.
- **Re-measure when things change**: on layout, rotation, window resize, sheet height changes, and once the keyboard settles.
- **Use one pattern for the room**: a filler at the foot of the screen or sheet that grows to the overlap, with the docked thing sitting on it. Screens and sheets get it from a shared frame component, so nobody hand-rolls it again.

Once everything uses it, delete the old systems. Leaving the old systems in place means two of them fighting.

## 3. The Composer

One component, used by every Composer surface, docked above the keyboard and **outside** the scrolling list, one per screen or sheet.

**The field:**

- Empty, it's exactly one line tall, and at least a comfortable 44-point tap target.
- It grows as text is added, to about six lines, then scrolls inside itself. Cap the height at the smaller of "about six lines at the current text size" and **40% of the window**, so the conversation keeps most of the screen even at the largest text sizes.
- After sending, it snaps back to one line. Watch for platforms that size a text field from its *previous* content: an emptied field staying tall is a common bug.
- When text arrives all at once instead of being typed, measure the field again on the next frame. That covers a restored draft, editing an old message, a share, a picked @mention, a multi-line paste, or the first character in an empty field. Otherwise it sits in a one-line box until the next keystroke.

**Around the field:**

- A **Send** button. On a phone, Return adds a new line; Send sends. (If the platform can tell a hardware keyboard's Enter from the soft Return, Enter may send; otherwise leave it and note it.)
- **One context chip** above the field saying what's being written, with a way to clear it:
  - "Replying to Sam" plus the first line of their message.
  - Where a comment will land, e.g. "Comment on [section ▾]", with a way to change it.
  - "Editing your message".
- Slots for the things some surfaces need: an attach button, an attachment tray, @mention suggestions, an error line. The Composer offers them; each surface fills them in.
- **The Composer owns no state.** The text value and change handler come from the screen, so each surface decides its own drafts and limits.

**Behaviour:**

- **Reply never opens a new box** in the list or a second sheet. It sets the reply chip on the docked Composer and focuses it.
- **Opening a screen doesn't focus the field.** The keyboard appears only when someone taps the field or taps Reply or Edit.
- **Sending brings your message into view** at the bottom of the conversation.
- **If sending fails, the text stays** and an inline error appears. Never lose what someone wrote.
- **Drafts survive** closing a sheet and opening it again, at least while the app is running. Say which surfaces keep drafts on disk and which in memory. Clear them on sign-out.
- **Dismissing the keyboard:** dragging the list down pulls the keyboard away with your finger (interactive dismissal). Tapping a button in the list works on the first tap; it shouldn't take one tap to close the keyboard and another to press the button.
- **Look:** an opaque dock in the app's design tokens, not a translucent box floating over content. Toasts and banners in a sheet with a Composer go at the top so they don't collide with it.

## 4. Forms on the same layer

Form surfaces don't get a Composer. Instead:

- Fields stay **inline**, where they are on the page.
- The action row (Save / Cancel, or the single submit) **docks above the keyboard** using the same keyboard layer.
- The **focused field is always kept in view**, scrolled clear of the docked actions and the keyboard. That includes moving between fields and a field growing as you type.
- If a form lives in a sheet, the sheet **scrolls** once its content is taller than the space left.

## 5. Large text, within reason

People who need bigger text should get it, but the interface shouldn't break:

- Cap **interface text** (labels, buttons, chips, the Composer field) at **2x** the default size. Apply the cap once, app-wide, rather than on hundreds of components.
- **Don't cap reading text**: message bodies, notes, documents. People reading need the full size.
- A link or span inside reading text should **inherit** its parent's size, not take the cap, or it comes out smaller than the words around it.
- At the largest sizes, sheets and forms **scroll**; nothing gets clipped.

## 6. Check it properly

Run it yourself on a simulator or emulator, not just in tests. Take screenshots. Check:

- Every Composer and form surface from your inventory.
- Opening and closing the keyboard, and dragging it down slowly; the dock should stick to it the whole way.
- Inside a sheet at each height it can take, and in a centred iPad sheet, with no double lift.
- Typing past six lines, pasting a long block, sending and confirming the field returns to one line, restoring a draft.
- Reply and edit chips: set, clear, send.
- The largest accessibility text size.
- Rotation, and a small phone as well as a large one.
- Android if we ship it; flag anything you couldn't check.

Add unit tests for the pure bits: the overlap maths, the field's height cap, and when to re-measure.

## 7. Write it down

Add a short design doc to the repo covering the two kinds of surface, the rules above, the decisions I made, what you built and where it lives, and a "Not built" list with the reason for each gap. Future screens should be able to follow it without asking.

Open one pull request for the change, with before-and-after screenshots of the worst offenders from your inventory.
