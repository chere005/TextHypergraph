<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

- Text Hypergraph is a static browser app that turns text into ordered hypergraphs. `dist/` is the hand-written source and the published site; there is no build step, so edit it directly.
- The default branch is `text-hypergraph-demo`.
- Test with `node --test tests/*.test.mjs` (no packages to install); serve with `python3 tools/serve.py` (port 8782, loopback only).
- `dist/engine.mjs` builds and searches graphs, `dist/syntax.mjs` parses English, and the `*-worker.mjs` files do the heavy counting. The tests and `tools/` import these modules in Node, so keep browser globals out of their top level.
- The site is served under `/text/`: keep asset and data paths relative.
- Generated data, never edited by hand: `node tools/run-samples.mjs` writes `dist/data/runs.json`; `node tools/prepare-bible.mjs` writes `dist/data/bible.json` and the book texts; `tools/build-collection-hypergraph.mjs <manifest> <output-prefix>` writes the collection hypergraph. After an engine or syntax change, rerun the samples and review the difference.
- `dist/data/bible/kjv-gutenberg-10.txt` is archived byte for byte; do not change its line endings.
- `dist/vendor` is third-party code; keep its licence files and `dist/licenses.html` in step with it.
- `tools/deploy-nfs.sh` publishes the committed `dist/` to the live site; it is not a test step.
