# Ticket 100 release check on Windows

**The preregistered construction passed on the first reader-visible generation with the paper-wide planner.** Job `22320455-479f-4d2a-ad5a-4d13148b70b1` generated four free vertices, four dependent side midpoints, all four edges of each quadrilateral and both original diagonals in its overview. The verifier used zero component retries and zero resumes. The job format does not persist the number of internal definition-correction calls, so the result establishes first reader-visible success and valid initial evaluation of the saved definition.

## Input and attempts

The [original preregistration](../protocol.md) fixes the paper, byte hash and two vector identities. The unchanged [original results](../results.md) record the Qwen parsing, selection and validation failures, the unsuccessful reader retry, and the separate service interruption. The [diagnosis](diagnosis.md) compares what the models could see with the actual saved chapters, selected passages and schema constraints. The [Qwen response audit](qwen-response-audit.json) includes hashes and the decisive fields from the preserved outputs.

| Fresh Windows Deep read | Provider and input | Result |
| --- | --- | --- |
| Schema and chapter-local guidance, before the separate plan | Existing Codex subscription, `gpt-6.2-sol`, default effort, port 57955. New incognito library import of the identical 17-page PDF, English generation, interactive figures, blank focus, image crops off, no repository. | Six chapters and seven ready cards. No four-side midpoint construction. Page-2 chord experiments recurred across chapters. No target card to retry. [Record](codex-before-planner.json) |
| Fixed source-first planner, code `aa76867` | Same Codex model and settings, OS-assigned port 61143. A private SQLite backup and file copy of the original disposable T14 library retained the original PDF version UUID `1957391b-0695-4d59-a4fa-ed98cc960339`. Selected that version in the Windows browser and clicked **Start Deep read**. | New job, empty initial chapter/component state. Six chapters completed, all five selected cards ready. The source plan chose `p1b7`. The overview attached its question directly after “Build a Varignon parallelogram”. Its primary card rendered and accepted the drag. [Generated chapter, component, provenance and follow-up](geometry-reading.json) |

The blank focus, PDF, reader settings and model were the only generation inputs supplied by the verifier. The question, numerical oracle, original job outputs and test fixtures were outside the model input. The restored library was separate from the original disposable directory and the user's library.

## Operation and independent check

Using the actual Windows Chromium reader, the verifier measured the centers of the rendered SVG points and read the numeric controls. The initial 3-unit AB span occupied 67.5 CSS pixels. The fixed 2-unit BC span occupied 45 pixels at both settings. The graph origin was the center of the square board. The accepted coordinate tolerance was 0.03 graph units. An initial drag toward Q yielded no observed change and was excluded. The verified pointer drag from A toward M changed A's x-coordinate to its allowed bound. B, C and D stayed fixed. [Pointer events, coordinates and calculations](browser-measurements.json) · [Dragged board](dragged.png)

| Setting | M, N, P, Q from the rendered board | N−M = P−Q = (C−A)/2 | P−N = Q−M = (D−B)/2 | Areas, outer / inner |
| --- | --- | --- | --- | --- |
| A = (−1.5, −1) | (0, −1), (1.5, 0), (0, 1), (−1.5, 0) | (1.5, 1) | (−1.5, 1) | 6 / 3 |
| A = (−0.75, −1) | (0.375, −1), (1.5, 0), (0, 1), (−1.125, 0) | (1.125, 1) | (−1.5, 1) | 5.25 / 2.625 |

Every measured midpoint equaled the average of its two endpoints in both settings. The four signed turning cross products had the same strictly positive sign for each outer quadrilateral. The shoelace areas agreed with the displayed readings. The reader saved a written observation with the changed positions.

**Grounding.** The card's evidence dialog points to Theorem 1.1 on PDF page 1, printed page 5, of the original imported version. Its passage explicitly identifies the four side midpoints, the parallelogram conclusion and the half-area relation. In a first-attempt real-model follow-up after measurement, the reader requested a distinction between the source claim and its derivation. The answer cited that page and derived both directed vector identities by subtracting midpoint position vectors, with the correct order QP and MQ. It treated the coordinates as teaching examples and did not claim knowledge of the measured drag. [Original evidence dialog](source.png) · [Full answer and references](geometry-reading.json)

## Regression coverage

- On the new planner path a fresh real-model reading of the pinned Swish v1 PDF generated an adjustable Swish curve in the overview. Evaluating its saved definition through the reader parser at −1 and +1 produced −0.26894142137 and +0.73105857863, respectively. Both agree with the independently evaluated page-1 formula. [Math regression](math-regression.json)
- A separate fresh reading of the pinned SqueezeNet v4 PDF discovered the advertised repository and generated a Fire2 graph. The two expand nodes share squeeze as input, both lead to concat, and concat leads to Fire3. The verifier independently fetched both original v1.0 prototxt files at commit `51147dc0681638c28aad593b9e923f3500117125` and checked every quoted range in the selected graph. Deployment ranges include 60–75, 76–92 and 93–99 for the two expands and the merge. [Source regression](source-regression.json)
- These two regression readings used the production PDF importer, connection and reading services in separate temporary libraries, the real Codex subscription, Chinese generation, blank focus and paper-only launch. Their numerical and source checks operate on live generated records. Reopening the resulting jobs in Windows Chromium showed Swish readouts −0.2689 and 0.7311 at the two inputs. Selecting each Fire2 expand module and the concat module exposed their respective deployment ranges. [Observed reader outputs and selected lines](regression-browser.json). The primary T14 check used the normal browser form and pointer input.
- Production build passed. `npm test` passed 69/69. Windows Edge passed 7/7 in the acceptance checkout. To reproduce on the integration branch, run `npm ci`, `npm run build`, `npm test`, then `node --test --test-concurrency=1 browser/construction.js browser/graph-playback.js browser/parameter-curve.js browser/question-demos.js browser/reader-theme.js`. The supplement scenario lives in `browser/construction.js` on the integration branch. [Recorded test outcomes](test-outcomes.json)

The live release result covers the selected forward construction. The overview also discussed the inverse construction and included a second marker, but the job had no second overview card. The original failure evidence remains applicable to those original readings.

## Separate guided diagnostic

A fresh **Guided deep read** used the original PDF version, blank focus and the same real Codex subscription. Its first overview failed the structured JSON check at 0/2 stages. Resuming the same job produced the overview and a six-module route. For the resume, a pass-through observer recorded the ordinary Codex request and response without changing either. All 17 pages, including Theorem 1.1 at guided passage `p1.3`, and the shared construction schema were present in the route prompt. The raw route proposed one simulation across ten questions. It chose a scalar line in the rhombus case, with slope b/a and y = (b/a)x, which the parser accepted. The geometry questions were conceptual or asked about the inverse problem; none contained a proposed construction. This run directly distinguishes a model omission from a rejected or unrenderable geometry object. The guided result is separate from the passing Deep read. [Guided request/response audit](guided-diagnostic.json)

## Post-review repeat

A fresh Windows Deep read at `78c50ed` used the same pinned PDF, blank focus, English, image crops disabled, and the authorized Codex `gpt-6.2-sol` connection. Opening prose appeared at 11.2 seconds, the source plan returned at 93.2 seconds, and the reading completed all six chapters and seven cards. The primary construction opened without a reader retry or resume.

A pointer drag changed A from (−1, −0.5) to (−0.75, −0.5). Both directed midpoint identities held, and the displayed inner-to-outer area ratio stayed 0.5. The evidence link opened Theorem 1.1 on PDF page 1. [Browser coordinates, readouts, and citation](post-review-measurements.json)

An exploratory 60-second planning limit omitted the target construction. A later run generated it but timed out during a concurrent frontend rebuild. The final fresh run held the build fixed. The production build, 73 default tests, 19 focused tests, and the serial rerun of nine Windows Edge cases passed. An earlier Edge run timed out selecting the Stages tab.
