# Controlled Windows regression

This run uses the separate circumcenter fixture in a temporary library and scripted feedback. The held-out paper is in another library.

| Reader operation | Verified outcome |
| --- | --- |
| Drag C to (0,4) with A=(−3,0), B=(3,0) | Three radii read 3.125. Distances measured separately from the rendered point centers agree within 0.03 graph units. |
| Record this setting, then drag C to (0,0) | O and the circumcircle disappear. The surviving base reads 6. The message identifies the parallel bisectors. A, B, C and both bisectors remain visible. |
| Answer while collinear, citing only the valid setting | A controlled HTTP 400 interrupts feedback. The original payload has one citation and a separate collinear submission with its reason and base, and no radius. |
| Restore C to (0,4), then retry feedback | O, the circle and three radii return. The complete retried assessment payload equals the original. The UI acknowledges the explanation and calls for another observation. |
| Move to collinearity, cite the failure, restore C to (0,3) and supplement | The two answer fragments cite heights 4 and 0 respectively. The second citation retains the reason and omits the radius. The submission itself has radius 3. The UI reports sufficient observations. |
| Restart the server and reopen the reading | The original submission and second citation both replay the collinear reason. The supplementary submission still shows radius 3. |

The added record-then-drag assertion initially observed height 4 after a requested move to 0. JSXGraph caches the board origin for one second, during which adding an observation can shift the plot. The board refreshes that origin at pointer-down. The Windows Edge regression runs through the normal controls against a temporary HTTP server.

Reproduce with `npm ci`, `npm run build`, and `node --test --test-concurrency=1 browser/question-demos.js browser/construction.js browser/reader-theme.js`. On this checkout the build succeeded, all three browser tests passed and `npm test` passed 58/58.
