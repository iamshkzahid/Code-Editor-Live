# Precision Studio — Beginner Usability Test (Guided Recovery Participant Validation)

## 1. Purpose
Determine whether beginner developers can independently understand and recover from a coding error using PRECISION STUDIO.

We want to discover:
- Whether users notice problems without being told where to look.
- Whether they understand the explanation.
- Whether recovery guidance helps them take the correct action.
- Whether they can successfully fix the error.
- Whether they trust the resolution confirmation.

## 2. Study Setup
- **Participants**: 3–5 beginner developers or first-year CS students.
- **Duration**: Approximately 15 minutes per participant.
- **Environment**: PRECISION STUDIO running locally in Chrome.
- **Test Project**: A small React counter application with one deliberately introduced syntax error.

Expected behavior:
- The application should display a counter.
- Clicking the increment button should increase its value.
- Clicking Reset should return it to zero.

Before each session:
- Restore the same original project state.
- Confirm that the test error is present.
- Confirm that the application can detect the error.
- Check that no other unrelated errors exist.

Do not show the participant the broken file or tell them where the problem is.

## 3. Introduction (1 minute)
*"We are testing a development tool, not testing you. There are no right or wrong approaches. Please work as you normally would, and say aloud what you are thinking. I will observe and take notes, but I won't help unless necessary."*

Use anonymous identifiers: P1, P2, P3, P4 and P5.

## 4. Participant Task
**Task: Get the counter application working.**
*"Please get this small counter application working as expected. The number should increase when you click the increment button, and Reset should return it to zero. Use the development environment as you normally would."*

Do not mention:
- Syntax errors, Problems panel, Guided Recovery, diagnostic explanations, specific files, or lines.

## 5. What to Observe
- **Problem discovery**: Time to discover, time to understand explanation, explanation understood (Yes/Partially/No).
- **Guided recovery**: Time to reach code, time to correct, recovery guidance useful (Yes/Partially/No), external hints required.
- **Successful resolution**: Task completed, resolution confirmation trusted, confidence (1–5).

## 6. Facilitator Rules
- Do not point to the Problems panel, explain the error, suggest files, or take control.
- If stuck, ask: *"What are you thinking of trying next?"*
- Provide minimal consistent hints only if needed.

## 7. Post-Session Interview (2–3 minutes)
1. "What was the most confusing part of the experience?"
2. "How would you describe the explanation you received?"
3. "Which part of the recovery process helped you most?"
4. "Was there anything you expected the application to do but it didn't?"
5. "How confident were you that the problem had actually been fixed?"
6. "What would you improve about this experience?"

## 8. Participant Results Table

| Metric | P1 | P2 | P3 | P4 | P5 |
|---|---|---|---|---|---|
| Found diagnostic independently | | | | | |
| Time to understand (seconds) | | | | | |
| Understood explanation | | | | | |
| Found relevant code independently | | | | | |
| Recovery steps useful | | | | | |
| Completed task | | | | | |
| External hints required | | | | | |
| Trusted resolution | | | | | |
| Confidence (1–5) | | | | | |

## 9. Findings & Success Criteria
- Success criteria: Participants independently discover, understand, find code, correct, and verify.
- Scope limitation: Initial study tests syntax/compilation error recovery; runtime and dependency scenarios validated subsequently.
