# Issue 99 · Paper-only source and architecture reading

The original integrated reader failed both preregistered questions. A fresh reading after the fix passed both in the overview chapter. Both jobs used the same SqueezeNet v4 PDF, the normal Windows library import, Chinese **完整精读**, a blank focus, the default interactive options and a real Codex subscription. The reported chapter model was `gpt-6.2-sol`. Each job used an empty temporary PaperMaster library on an OS-assigned loopback port. The Windows browser used T3's incognito Chromium 152 profile. The app received only the local PDF. The oracle, repository address, commit, component schemas and questions were never entered into either reading.

| Attempt | Observed outcome |
| --- | --- |
| First, integrated code `81a9c11` | Six chapters. The overview described the branches and concatenation. The sole control was a parameter-count formula in the mechanism chapter. The library showed zero repository snapshots. Source selection and graph navigation both failed. [Job record](first.json) · [Reader](first-overview.png) |
| Single-item recovery | The first job created neither target component, so neither had a retry button. No live recovery was claimed. |
| Fresh first generation, fixed code `57d6936` | The PDF-only launch pinned the authors' repository. The overview offered both independent paths, the merge and selectable source ranges on its first component generation. [Fresh job](fresh.json) · [Observed clicks and selected source hashes](navigation.json) |

The [questions, source roles, expected lines, path, PDF hash and official commit](expectations.md) were committed before the first launch in `d4b68da` and reaffirmed before the fresh launch in `57d6936`. Searching the integrated checkout for SqueezeNet, its arXiv ID and Fire modules returned no matches. The normal PDF importer displayed the conference running header as the paper title in both runs. The version, 13 pages and byte hash identify the paper independently of that label.

## Source and path comparison

Clicking the squeeze node on the canvas selected it in the module list and exposed both downstream choices. Following the 1×1 route reached Concat. Its upstream choices returned to either expand branch. From the 3×3 branch I went back to squeeze, followed that branch forward and continued through Concat to Fire3. The reader showed a shared 16-channel input, two 64-channel outputs, padding 1 on the 3×3 path and a 128-channel concatenated output. [Branch map](branch-map.png) · [Merge in the reader](merge.png)

At each node I opened **原始证据**, inspected the selected training definition, and clicked the deployment definition. Every selected link resolved to the preregistered commit. I compared the line numbers and rendered source text with independently downloaded raw files at that commit. The ten windows contain 144 matching lines, including the ReLUs immediately following the convolution definitions. Each selected role identified an implementation. [Selected 3×3 definition](expand-source.png)

| Reader node | Expected decisive deployment lines | Displayed deployment lines | Displayed training lines |
| --- | --- | --- | --- |
| Squeeze | 44–59 | 44–59 | 79–97 |
| Expand 1×1 | 60–69 | 60–75 | 98–116 |
| Expand 3×3 | 76–86 | 76–92 | 117–136 |
| Concat | 93–99 | 93–99 | 137–143 |
| Fire3 consumer | 100–108 | 100–109 | 144–156 |

## Diagnosis and controlled checks

The PDF advertised an implementation, but interactive deep reading only supplied repositories previously attached to the paper. The importer also excluded Caffe network definitions, and the graph parser retained a symbol reference while discarding per-node source ranges. The fix discovers an unambiguous title-page GitHub availability statement, fetches a pinned snapshot, includes declarative network sources and uses the repository workbench's exact-range validator and source viewer on generated graph nodes. Repository discovery is limited to recognized title-page availability wording. The live result covers one paper and provider.

The first integrated playback browser regression timed out waiting for a graph. Its controlled chapter returned prose and expected the legacy fixed graph slot. The updated fixture proposes its graph through the normal question-demo protocol and checks the linked PDF inside the execution evidence. Windows Edge 158 passed the play/pause, manual route, evidenced execution label, one-pass stop and reader-triggered second iteration checks. The unit cases reject reversed or unsupported order, an unpinned commit and invalid loop conditions. The question-demo browser suite separately exercised successful single-component retry. All 58 Node tests and the three selected Edge browser tests passed.

The fresh job finished all six chapters with four ready graphs. The source and navigation comparison above covers the overview graph. No provider outage or manual retry occurred in either live job.
