# Teaching sample acceptance · #83

Windows build 10.0.26300, Microsoft Edge 158.0.4370.45, Node 22.20.0. Both samples passed in each cell below. Each link opens a screenshot of the rendered sample after interaction.

| Interface | Light | Dark |
| --- | --- | --- |
| 中文 | [量角](angle-zh-light.png) · [Softmax](softmax-zh-light.png) | [量角](angle-zh-dark.png) · [Softmax](softmax-zh-dark.png) |
| English | [Angle](angle-en-light.png) · [Softmax](softmax-en-light.png) | [Angle](angle-en-dark.png) · [Softmax](softmax-en-dark.png) |

## Reproduce on Windows

With Node 22.16+ and Edge installed, run from the checkout root in PowerShell.

```powershell
npm ci
npm run test:teaching-samples
```

Set `$env:PAPERMASTER_SAMPLE_EVIDENCE` to an output directory before the command to capture the eight images again. The sample test starts the production CLI with a temporary library and port 0, visits its root URL, selects a paper in the library, opens Reading history and selects the completed reading. The fixtures stand in for existing saved readings. Browser media emulation enables the reduced-motion preference. The guided-feedback test uses the built frontend and local HTTP service with a controlled model stream.

## Observations

- **Draw2Think.** Dragging the endpoint yielded 259° on the ray and 101° in the conventional-angle output. With keyboard step selection, the moving ray had a thicker stroke in the measurement step. Switching to 回填观测 changed the rendered equation, snippet and source link from the conversion at lines 1296–1297 to the observation at lines 1070–1071. Both links selected commit `1941cd7db0c6b80773e9f207c7b4d965e99f394a`. Expanding preserved 259°. After 39 left-arrow presses and collapse the ray and slider showed 220°, the output showed 140°, and 回填观测 remained selected.
- **Softmax.** Keyboard adjustment changed only score A, from 2 to 4, with B = 1 and C = 0. The displayed denominator changed from 11.1073 to 58.3164. Weights changed from (0.6652, 0.2447, 0.0900) to (0.9362, 0.0466, 0.0171). The test compares substitutions, result values, chart labels and rendered bar widths with independent calculations. Both samples check rendered text contrast.
- **Guided reading.** Opening the saved guided reading from history, expanding at 259° and collapsing at 220° preserved the bottom draft in each locale/theme combination. At 1600 × 1000 the question and composer fit onscreen together. At 580 × 900, switching panes and opening and closing follow-up preserved the draft and inputs. The actual submit request carried the question and target IDs, step `inner`, expanded mode and 259°/101°. Exploration continued at 220° during streamed feedback.

## Handoff for #84

1. Independently select a third paper and record the paper version, page, exact supporting passage, variable domains, units and one worked input/output pair. Keep that pair as an independent expected result. For a source mapping, record the repository URL, full commit, path and line range.
2. For a formula, use the [Softmax test data](../../../test/fixtures/softmax.mjs) as a shape reference. Supply inputs, ordered expressions, outputs and a bar/curve or geometric mark. Store the object as the saved section’s `simulation`; the reader validates it with `parseDemo`. Include the evidence in the reading and verify it through the reader’s evidence entry.
3. For a coordinated walkthrough, the [geometry fixture](../../../test/fixtures/geometry.mjs) shows the raw proposal and material context. Pass the proposal, actual versioned page text and any pinned file excerpts through `repositoryGraph`. Its steps map quantity IDs to formulas and evidence. Put the returned graph in the section’s `repository.graph`. Verify that the paper link opens the intended page and any implementation link opens the recorded commit and lines.
4. Reuse the temporary-library setup and library → Reading history path in the [browser test](../../../browser/teaching-samples.js). Vary an input, select a step with the keyboard, expand and collapse, and compare the rendered result with the worked pair. Record inputs, observed outputs, source locations, screenshots and reproduction command. A paper-specific React page or a production title branch fails #84. The third-paper choice and verdict belong to its independent verifier.
