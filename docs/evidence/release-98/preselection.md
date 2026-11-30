# Held-out reader question, recorded before generation

Ramachandran, Zoph and Le, *Swish: A Self-Gated Activation Function*, arXiv:1710.05941v1. [Versioned PDF](https://arxiv.org/pdf/1710.05941v1). The 12-page PDF has SHA-256 `8601571a76e36a43793c9b9ef5c79535c2a0b2620ee3a5d54190e48bbc4e7b65`. Local Git history and fixture searches found no use of Swish or this identifier before selection.

Question. How does Swish respond to inputs −1 and +1? Does negating the input simply negate the output?

Independent expectation from page 1. For x = −1, x sigmoid(x) = −1/(1 + e) ≈ −0.268941. For x = 1, the result is 1/(1 + 1/e) ≈ 0.731059. Negating x changes the magnitude because it also changes the sigmoid gate. Accept displayed values within 0.001. Use the normal reader controls, holding any gate coefficient at one. Only the PDF goes to the reader.
