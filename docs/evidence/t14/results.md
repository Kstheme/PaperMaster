# Held-out Windows reading results

The preselection commit is `3b94146`. Before selection, the published integration and both prerequisite histories had no matches for Varignon, Nagydobai or Minculete. The 17-page PDF imported through the browser has the SHA-256 in [the protocol](protocol.md). All readings use the same imported version, `1957391b-0695-4d59-a4fa-ed98cc960339`, in a disposable library.

The reader selected **Deep read** with interactive figures enabled, English generation, blank focus and no repository. Image crops were disabled for this text model. Local Qwen2.5-7B-Instruct (Q4_K_M) ran under llama.cpp b12864 on the Windows GPU, bound to loopback. Both GGUF shards were checked against the publisher's SHA-256 values. The app used port 58024 and inference used 58025. The unauthenticated loopback service received a public placeholder for the client's required credential field.

| Attempt | Reading | Outcome |
| --- | --- | --- |
| Original first generation | `00041ee6-cff2-4506-84b9-fac0c88f7ae4` | **Failed.** 0/6 sections. The provider completed 645 tokens without truncation. PaperMaster rejected the section as invalid JSON. |
| Reader-initiated resume | Same job, same local model | **Recovery failed.** The provider completed a second response without truncation. The same section-format error remained, with no construction to operate. |

[Windows reader after resume](first-reading.png). These two responses are separate from the intentional HTTP failure used in [controlled feedback](controlled.md).

Fresh reading after native JSON output, `6989bf8a-008e-4399-bf89-8a0ed186c1e0`. **Failed the geometry criterion.** All six chapters completed, but all six model responses omitted demonstrations. The method chapter discussed the geometric relationships. There was no selected component for single-item recovery.
