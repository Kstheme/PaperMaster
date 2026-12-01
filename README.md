![PaperMaster logo and a diagram linking a paper, a measured angle, and a research note](docs/brand/papermaster-hero.svg)

# PaperMaster

**Follow a research idea from paper to implementation.**

[简体中文](README.zh-CN.md) · [Project homepage](https://kstheme.github.io/PaperMaster/) · [Quick start](#quick-start) · [Tutorial](#tutorial) · [Releases](https://github.com/Kstheme/PaperMaster/releases)

PaperMaster is a local paper-reading workspace. Import a PDF or arXiv paper, explore its methods with interactive figures and equations, trace the implementation at a pinned commit, and keep source-linked notes.

![The PaperMaster angle demo and source links for the Draw2Think paper](docs/images/home-workbench-en.webp)

PaperMaster uses the [Draw2Think paper](https://arxiv.org/abs/2605.20743v1) as a repository reading example. In the [homepage angle demo](https://kstheme.github.io/PaperMaster/#tour), set the ray to 285° to see why the code returns 75°.

## Quick start

Use **Node.js 22.16+**. Install **Git** for repository reading.

```sh
npm install -g papermaster-reader@latest
papermaster
```

1. Open the local address printed in the terminal, usually `http://127.0.0.1:43947`.
2. Import a PDF with extractable text or paste an arXiv link, then configure **Model connection**.
3. Choose **Skim** for an overview, go straight to a deep read, or select **Repository reading** for a paper with a public GitHub repository.

The reading modes below are documented for npm **0.6.0**. To install a specific GitHub release, download its `.tgz` and run `npm install -g ./papermaster-reader-<version>.tgz`. If PowerShell blocks the Windows shims, use `npm.cmd` and `papermaster.cmd`. Run `papermaster --help` for data-directory, port, and browser options.

## From reading to evidence

| What you want to do | What you can do in PaperMaster |
| --- | --- |
| Understand a method | Explore an architecture, vary equation inputs, compare reported results, or check your understanding with guided exercises. |
| Check the implementation | Follow a teaching step to the corresponding source lines at a pinned commit. |
| Keep what you can revisit | Add annotations and follow-up excerpts to the main note, or organize methods and evidence across papers and export a confirmed snapshot. |

Your library lives on your machine. During generation, relevant paper material and selected source excerpts are sent to your chosen model according to your reading settings.

## Tutorial

The screenshots below show the first-reading guide, reading setup, highlight notes, and the method table.

### 1. Open an empty library

![The first-reading guide with import, model connection, and reading steps](docs/images/readme/start-en.webp)

A new data directory has no sample paper. The main area says **Start from an empty library**, with three steps: **Import a paper**, **Connect a model**, and **Start reading**.

You can do them in that order. Import a PDF with extractable text, or paste an arXiv link. Then add a model connection. Then choose **Skim** and start it. The guide closes and the paper workspace opens, with the job queued or running.

**Skip the guide** opens the workbench immediately. Refresh the page and the guide stays skipped for this directory. Start PaperMaster again with another `--data-dir` and the guide is back. An existing library, with papers and notes already in it, opens straight into the workbench.

### 2. Connect a model

Open **Model connection** in the top bar.

| Provider | What you need |
| --- | --- |
| Codex subscription | Codex CLI installed, then `codex login` |
| OpenCode | Install OpenCode v2 and configure a model there. PaperMaster uses the local OpenCode connection. |
| Claude Code | [Claude Code CLI](https://code.claude.com/docs/en/setup) with a provider enabled in [CC Switch](https://cc-switch.atomgit.com/en/user-manual/5-faq/5.1-config-files.html). Choose from the model list, follow the local default, or enter a model name. You can also provide a separate Anthropic Console API key |
| Antigravity CLI | [Antigravity CLI](https://antigravity.google/docs/cli/headless/) installed. Run `agy` to sign in with Google, then select a model in PaperMaster |
| OpenAI, Claude, or Gemini API | Model name, and an API key in the system credential store or an environment variable ending in `API_KEY` |
| OpenAI-compatible endpoint | HTTPS base URL, or HTTP on localhost |

Add two connections if you want a spare. Mark one **Default**. You can **Check** a connection before a long reading.

The Claude Code and Antigravity CLI connections send text only, so interactive readings use extracted text without PDF image crops.

A connection cannot be deleted while a job that uses it is queued or running. After the job finishes, **Delete** removes it. If it was the default, PaperMaster does not pick another one for you. The next reading waits until you choose a remaining connection. Older readings still show the model they used. **Resume with the selected connection** can continue a job on a different connection.

### 3. Choose how to read

![Reading modes and the detailed interactive setting in PaperMaster](docs/images/readme/reading-en.webp)

On the paper's **Read** tab, pick one mode. They do not have to be done in order.

| Mode | Use it when |
| --- | --- |
| **Skim** | You want the paper in one pass |
| **Deep reading** | You want the method, formulas, and experiments, with interactive cards |
| **Guided deep read** | You want a reading plan, practice questions, and feedback on your understanding |
| **Repository reading** | The paper has a public GitHub repository, and you want the implementation at one commit |

A deep read can be text-only, core interactive, or detailed interactive. Interactive levels can include architecture, formula, and experiment cards where the material supports them. For repository reading, paste the repository URL. The commit is stored with that reading record.

**Multi-paper comparison** and **standalone questions** are not in the launcher yet. Topic method tables already support comparing methods across papers. **Ask about this** from a finished chapter is available.

### 4. Use the cards

Architecture, formula, experiment, and repository steps use the same card: **title**, **actions**, **result**, **evidence**, and **save**. Architecture diagrams and formula demos use the darker engineering card, the same family as the repository walkthrough. Experiment tables stay on the lighter paper card.

In a finished deep reading:

1. On a formula card, change an input. The computed result updates. Open the evidence if the paper figure was captured. **Record this trial** writes the inputs and outputs into the main note.
2. On an architecture card, use **Next step** and **Previous step**. **Ask about this step** starts a follow-up with that step's title.
3. On an experiment card, filter by dataset, select two rows, and read the difference. Open the source figure or table.
4. On repository steps, move through the sample. **Formula and code** puts the paper statement next to the pinned source. Evidence for a practice step appears after you answer it.

The same cards work in a narrow window. Inputs stack, and buttons stay large enough to tap.

### 5. Keep a passage

![A highlighted passage beside its saved annotation](docs/images/readme/keep-en.webp)

In the chapter body, select a sentence. The toolbar offers yellow, green, blue, and pink, plus **Write a note**.

- Choose a color and keep reading. The highlight is stored on this reading record. Refresh, reopen the same record, and the color is on the same sentence. Another reading of the same paper does not show it.
- **Write a note** opens a side panel on a wide screen and a bottom sheet on a phone. You can see the excerpt while you write. **Save note** keeps it on the highlight. The main note does not change yet.
- **Add to the main note** copies the note, the excerpt, and a link back to the chapter. Open that link later and you return to the paper, the reading, and the highlight.
- **Delete note** removes the annotation and leaves the color. **Delete highlight** removes the color and the annotation together. Text already added to the main note stays.

### 6. Ask a follow-up

From a chapter, choose **Ask about this**. Ask a question, then a second one in the same thread. **Collapse** hides the thread. Open it again and both turns are still there. After a refresh, the thread is in the follow-up list until you delete it.

**Save to the main note** keeps the excerpt you select. **Delete this follow-up** removes the thread from the reading. The saved excerpt remains in the note.

### 7. Set the two languages

**Language settings** in the top bar has two controls.

**Interface language** changes the workspace: navigation, import, reading setup, cards, highlights, notes, model connections, follow-ups, and the method table. **Generation language** changes the language of a new deep reading, a new follow-up, and a new method candidate. Leave it on **Follow the interface** unless you want them to differ. An English interface can still generate a Chinese reading.

Switching the interface does not rewrite the paper, a finished reading, a saved follow-up, a method row, or a handwritten note.

### 8. Build a method table

![A topic method table showing the mechanism, practice, and source evidence](docs/images/readme/method-en.webp)

Open **Method tables**. Create a topic, for example `bounded search`, and optionally say which problem the table is for. Select up to twelve paper versions that already have a reading. **Generate candidates**.

A candidate shows the structural problem, the mechanism, the conditions, the concrete practice, and a source you can check. An experiment record includes the metric, the comparison, the data or conditions, the result, and the source. Outcomes can be effective, no clear improvement, or failure. If the paper explains a mechanism and does not test the effect, the row is marked **The paper does not check the effect**. A paper that only shares keywords is left out. If nothing qualifies, the preview can be empty.

**Apply** saves each practice as its own row. Rows that share a mechanism after the wording is normalized sit side by side, one column per paper. Older rows that have only the original fields remain under **Not yet distilled into a meta-method**.

Select rows, **Preview delivery**, then confirm. **Note export** and **Auto Research export** are the same snapshot. Edit the table afterwards and download the snapshot again: it is unchanged. The snapshot does not decide a target task, predict a result, or design the experiment. See the [export format](docs/auto-research-export.md).

### 9. Back up

**Backup** in the top bar downloads a copy of the library. Papers, readings, notes, highlights, and method tables are files in the data directory:

| System | Default directory |
| --- | --- |
| Windows | `%LOCALAPPDATA%\PaperMaster` |
| macOS | `~/Library/Application Support/PaperMaster` |
| Linux | `$XDG_DATA_HOME/papermaster` or `~/.local/share/papermaster` |

Generation sends the relevant paper excerpts, and for repository reading the selected source excerpts, to the provider you chose. Sending figure crops is optional on the reading form.

## Architecture and contributing

React and Vite provide the browser UI. The local Node.js service handles imports, reading jobs, and library access. Generation uses your selected model connection.

Run and verify changes locally before opening a pull request. Include reproduction steps when reporting an issue.

### Develop from source

```sh
git clone https://github.com/Kstheme/PaperMaster.git
cd PaperMaster
npm ci
npm test
npm run build
npm start
```

`npm start` serves the built `dist/` interface. Run `npm run build` again after changing `src/`.

[Interactive reading design](docs/interactive-reading-design.md) · [Platform design](docs/platform-design.md) · [Report an issue](https://github.com/Kstheme/PaperMaster/issues)
