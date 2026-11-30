# Held-out Windows reading results

The preselection commit is `3b94146`. Before selection, the published integration and both prerequisite histories had no matches for Varignon, Nagydobai or Minculete. The 17-page PDF imported through the browser has the SHA-256 in [the protocol](protocol.md). All readings use the same imported version, `1957391b-0695-4d59-a4fa-ed98cc960339`, in a disposable library.

The reader selected **Deep read** with interactive figures enabled, English generation, blank focus and no repository. Image crops were disabled for this text model. Local Qwen2.5-7B-Instruct (Q4_K_M) ran under llama.cpp b12864 on the Windows GPU, bound to loopback. Both GGUF shards were checked against the publisher's SHA-256 values. The app used port 58024 and inference used 58025. The unauthenticated loopback service received a public placeholder for the client's required credential field.

| Attempt | Reading | Outcome |
| --- | --- | --- |
| Original first generation | `00041ee6-cff2-4506-84b9-fac0c88f7ae4` | **Failed.** 0/6 sections. The provider completed 645 tokens without truncation. PaperMaster rejected the section as invalid JSON. |
| Reader-initiated resume | Same job, same local model | **Recovery failed.** The provider completed a second response without truncation. The same section-format error remained, with no construction to operate. |

[Windows reader after resume](first-reading.png). These two responses are separate from the intentional HTTP failure used in [controlled feedback](controlled.md).

Fresh reading after native JSON output, `6989bf8a-008e-4399-bf89-8a0ed186c1e0`. **Failed the geometry criterion.** All six chapters completed, but all six model responses omitted demonstrations. The method chapter discussed the geometric relationships. There was no selected component for single-item recovery.

Fresh reading after changing chapter selection guidance, `18d1bcdd-ebd9-425a-8efd-9c0916411dbd`. **Failed the geometry criterion.** Six chapters completed. The model proposed questions on the center locus and angle relationships. No proposal had a usable matching placement marker, and the reader had no component to retry. This prompted the heading and passage address changes.
Fresh reading after adding source and heading addresses, `206b1861-ba55-456f-9650-eda90cd0fc7d` at `36093b7`. **Failed the geometry criterion.** Six chapters completed. The method card cited equation (2.26) on PDF page 13 and asked the reader to derive the center locus. A second card lacked a valid page address. The method card failed validation even after the automatic correction. The model used numeric-string step IDs, algebraic strings as expressions, and objects in place of output IDs. The reader then clicked the method card’s individual retry. Both retry responses still used an invalid step ID and symbolic expressions. The visible result was “This card couldn’t be generated.” [Card after individual retry](generated-card-retry.png).

**Independent held-out measurement.** No run produced a manipulable four-vertex construction with derived side midpoints. There are no measured midpoint vectors for this paper. The circumcenter measurements in the controlled regression apply only to that fixture.

**Service outage, evaluated independently.** After the last individual retry finished, the evaluator stopped only the disposable loopback inference server and started a separate new reading, `636c4c52-9b5a-4e39-b1b6-72219d715a24`, through the same UI. It stopped at 0/6 with a model endpoint connection error. This deliberately interrupted attempt is **incomplete** and excluded from the generation verdicts. The UI exposed resume. [Outage in the reader](outage.png).

Final checks at the integrated source revision: production build succeeded, `npm test` passed 60/60, and the three Windows browser tests for question demos, construction and reader feedback passed 3/3. T14’s held-out release criterion remains open.
