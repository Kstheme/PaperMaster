# Third-paper acceptance · #84

**Pass on Windows.** After the #83 Draw2Think and Softmax handoff, the verifier selected Diederik P. Kingma and Jimmy Lei Ba, *Adam: A Method for Stochastic Optimization* (ICLR 2015), arXiv:1412.6980v9, 30 January 2017. Algorithm 1 gives two linked observations for a single control. With a zero initial first moment, changing the decay rate changes the raw estimate at the first timestep while its bias-corrected estimate recovers the gradient. This cancellation lets a reader check the direction of change and an invariant from the paper alone. [Original PDF, printed and PDF page 2](https://arxiv.org/pdf/1412.6980v9#page=2)

## Source and independent calculation

Algorithm 1 initializes the first moment to zero and updates it as $m_t=\beta_1 m_{t-1}+(1-\beta_1)g_t$. Its line annotated “Compute bias-corrected first moment estimate” gives $\hat m_t=m_t/(1-\beta_1^t)$. The algorithm applies these operations elementwise. The demo takes one coordinate, fixes the timestep at 1, and compares the two estimates in gradient units. The dimensionless decay rate lies in $[0,1)$ in the paper. The teaching controls sample 0 through 0.75 in increments of 0.25 and positive gradient coordinates 1 through 8 in increments of 1. These are illustrative slider ranges. [Algorithm 1](https://arxiv.org/pdf/1412.6980v9#page=2)

| Gradient | Decay | Independent raw calculation | Independent correction | Observed raw / corrected |
| --- | --- | --- | --- | --- |
| 4 | 0.50 | 0.50 × 4 = 2 | 2 / 0.50 = 4 | 2 / 4 |
| 4 | 0.75 | 0.25 × 4 = 1 | 1 / 0.25 = 4 | 1 / 4 |

## Windows reader observations

Windows 10.0.26300, Edge 158.0.4370.45, Node 22.20.0. The acceptance run imported the original 15-page PDF into a temporary library, seeded one completed deep reading with the [declarative formula](../../../test/fixtures/adam-first-step.json) and a versioned chapter citation, and opened the built app on an ephemeral loopback port.

1. From the library, select the paper, open **Reading history**, and choose **Deep read**. In the English light theme with reduced motion enabled, the initial result and bar labels read 2 and 4.
2. Select **Corrected first moment** using Enter, then expand the focus workspace. Press Right once on **Decay rate**. The substitutions, results, labels and relative bar widths agree with the second worked case. Collapse the workspace. The selected step, decay and results persist. [Expanded reader capture](worked-example.png)
3. Open **Evidence for this chapter**. The dialog identifies v9, Algorithm 1, page 2 and the quoted annotation. Follow the citation, then **Open this version’s PDF**. The reader requests the imported version, and Edge opens its PDF URL with the page-2 fragment. The test checks the original bytes delivered to the reader (SHA-256 below) and independently extracts PDF page 2 to find the algorithm and both update annotations. [Evidence dialog capture](chapter-evidence.png)

## Reproduce

With Node 22.16+ and Microsoft Edge installed, run from the checkout root in PowerShell. The PDF hash is checked before import. The screenshot directory is optional.

```powershell
npm ci
$env:PAPERMASTER_REUSE_PDF = Join-Path $env:TEMP 'papermaster-84-1412.6980v9.pdf'
curl.exe -fLsS https://arxiv.org/pdf/1412.6980v9 -o $env:PAPERMASTER_REUSE_PDF
$env:PAPERMASTER_REUSE_EVIDENCE = Join-Path $env:TEMP 'papermaster-84-captures'
npm run test:paper-reuse
```

Expected SHA-256: `eab9c73ae2ceda884b94830bda99312254bac4806f6c9f045cbab90721ecda31`. The [Windows reader test](../../../browser/paper-reuse.js) checks literal expected values independently of the demo evaluator. Companion regression commands are `npm test` and `npm run test:teaching-samples`.

## Limits and gaps

The verified path starts with an authored saved reading and covers one scalar first-moment update. Model generation, optimizer training, later timesteps and repository implementation mapping are outside this result. The existing chapter evidence entry opens the correct PDF page. Its locator stops at page granularity, so the reader locates the Algorithm 1 line using the quoted annotation. The test checks navigation, original bytes and page content; the native Edge PDF viewer’s final scroll position is outside its assertions. This case required only declarative data and a paper citation. All production changes come from integrating the prerequisites.
