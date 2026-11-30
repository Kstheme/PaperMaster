# Release acceptance for the math and step batch

**First fresh reading passed.** The verifier committed the independent expectations in `0db92a6c96057e6186d832d3e269dc89ab6f1d39` before generation. The Windows T3 reader (Chromium 152.0.7977.169) uploaded the PDF in an incognito profile. A new disposable connection record selected the existing locally authenticated Codex model. Six Chinese chapters and one card completed between 16:14:52 and 16:18:43 UTC on 2026-11-30.

The methods chapter asked how a positive gate can produce a negative local gradient. Its generated card plotted the derivative and separately displayed the forward activation. The verifier entered both inputs into the generated control and read the value labelled “Swish 输出 f(x)”.

| Input | Displayed gate | Displayed Swish | Independent Swish |
| ---: | ---: | ---: | ---: |
| −1 | 0.2689 | −0.2689 | −0.268941 |
| +1 | 0.7311 | 0.7311 | 0.731059 |

Both absolute errors are below 0.00005. The reader saved the comparison through “记录本次试算” at +1 and saw the main-note confirmation. The sign changes and the positive output has the larger magnitude because its sigmoid gate is more open. The evidence dialog linked to page 2 of the imported version, where the derivative is printed. Page 1 gives the forward definition used in the independent calculation. [First-run record](first-run.json) · [Reader readout](readout.png) · [Evidence dialog](source.png)

**Recovery and service interruption.** The first job finished with its only proposed card ready. The reader used zero retries and zero resumes. No service interruption surfaced. The controlled runs verified recovery, guided feedback and historical replay. The real-model result covers the selected math question and the saved reader explanation. It does not establish real-model guided grading or the accuracy of every chapter.

## Reproduce the real-reader run on Windows

1. Check out the preselection commit. Install with `npm ci` and run `npm run build`. Download the versioned PDF in [the preselection](preselection.md) and verify its SHA-256 with `Get-FileHash`.
2. Create an empty temporary directory. Start `node bin/papermaster.js --no-open --port 0 --data-dir <temporary-directory>`. Open the printed loopback URL in a fresh Windows browser profile. Use the existing locally authenticated Codex connection with model `gpt-6.2-sol` in this disposable instance.
3. Upload the PDF in the library. Select 完整精读 (Deep read), the imported v1 and the local model. Leave the optional focus blank. Keep the default in-text interactive figures and paper-image options. Click 开始完整精读. The question and expected values belong to the verifier and are never entered in the generation form.
4. Record the original job ID, terminal state, chapters and card statuses before attempting recovery. Open the relevant chapter and inspect the source, inputs and actual readouts. Use the prediction and tolerance pinned in the preselection. Record any resumed job or single-card retry separately. Following a product fix, create a new job for the same imported version.
5. Close the disposable reader and stop its server. No production library, model token, network trace or raw model transcript is needed to reproduce the checks.

## Controlled checks

Run from the same built checkout.

```powershell
npm test
node --test --test-concurrency=1 browser/parameter-curve.js browser/question-demos.js browser/reader-theme.js browser/teaching-samples.js
node scripts/verify-focus.mjs
```

All 53 Node tests and all four Windows Edge browser tests passed. The focus script passed in English, at widths 480 and 1600 in light and dark themes. Edge reported 158.0.4370.45, Node 22.20.0. The production build succeeded with third-party directive and bundle-size warnings. npm reported the existing React peer-version mismatch in the Mafs resize-observer dependency.

- The curve test operates the selected coordinate by pointer and keyboard, checks sampled graph points and displayed substitutions, changes parameters in focus view, and restores an invalid point.
- The teaching samples exercise the 2D vector transform and step selection in Chinese and English, with light and dark themes.
- The reader test exercises ordinary and reduced step motion, keyboard focus, draft persistence, separate feedback on observations and explanation, removal of observations, retry, supplement and historical replay after restart. Its temperature comparison keeps the two citations distinct from the submission state at temperature 3.
- The question-demo test exercises delayed rendering, retained reading position, invalid output, single-card retry, and missing evidence. These runs use controlled data and model responses.

## Integration

The verified remote branch was `refs/heads/spec/86-interactive-teaching`. Each SHA below returned exit code 0 from `git merge-base --is-ancestor <sha> 3f6377e16d14480a00890dbb8b5463c760c7afa8`.

- Base `27adc33782088327ec17923c3955cf10b247a18f`
- Curves and vectors `444381f3cf14fe15cc67c8c4724d8f466a882fd3`
- Step motion `4182846af4b82822fe14e34bd42ccda956312808`
- Observation feedback `8a5f8e2c08f0f374dc6a4676eee7b79325a5271f`

The merge retains Mafs and Motion, the coordinate-selectable curve, and step-related highlighting in the curve and quantity bars.
