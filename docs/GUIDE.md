# Text Hypergraph guide

The long version of the [README](../README.md): everything it used to say.

A browser-local tool for turning English, Japanese, and Voynich EVA text into ordered hypergraphs, tracing adjacent words, and exploring spelling patterns and English syntax.

[Open the hosted demo](https://seancheren.com/text/).

## Analysis

- Graphs preserve order, repeated words, and source offsets. The default counts every two- through five-word window within a sentence. Identical sequences share a relation.
- Graphs turn slowly by default. Drag to orbit or Shift-drag to pan. Choose **3D view**, **Front**, **Top**, or **Side**. **Frame selection** zooms to the current item. Press Escape to clear it.
- **Layout** presets arrange connections as clusters, shells, stacked layers, or a lattice. Adjust spacing, depth, link pull in Clusters, line visibility, node size, and rotation speed in **Layout settings**. Set depth to zero for a planar layout. The word and pattern workbenches share settings through their links.
- CV uses written English letters, with A E I O U as vowels and Y as a consonant. Each whitespace-separated pattern describes one word. `?` matches one letter of either class. `*` matches any number.
- Letter presets follow the selected format. English syntax has tree presets. Both fill the editable pattern and run the search.
- Walks follow attested adjacent pairs. Evidence shows whether the complete sequence occurs. A recombined walk keeps attested steps and has no full-sequence match.
- Syntax uses Compromise POS tags and a local phrase grammar. `S(NP,VP)` matches a sentence with those exact ordered children. Bare labels match subtrees by type, and `*` matches any label. Fragment and partial parses remain visible.
- Exported JSON includes the graph, source text, token offsets, and sentence spans.

## Corpus runs

Select a count to browse its full results. **Observed windows** are individual source occurrences in text order. **Ordered relations** group identical sequences and open every occurrence. The **CVC** shortcut filters the complete vocabulary by letter shape. Each list can be searched or downloaded as JSON.

The English **Observed patterns** catalog reports the node and its immediate children in order. Open a pattern to browse its occurrences, or use **Custom search** for nested patterns. **Compare** shows raw counts and normalized rates and can use one corpus as a reference.

**Pattern graphs** opens word shapes, 2–5-word shape sequences, English syntax productions, and English part-of-speech sequences. Each diamond represents one distinct ordered pattern. Members are shared vertices, and the numbered spokes on a selected pattern retain order and repeats. Select a member to filter the list, or open a pattern to inspect source examples. The graph shows a configurable number of matching patterns while the list and JSON contain the complete results.

The [sample manifest](../dist/data/samples.json) records editions and coverage. The [run results](../dist/data/runs.json) are computed from those exact files. They cover an original short sample, complete public-domain fiction, Longfellow's *Inferno*, the KJV *Ecclesiastes*, excerpts from Darwin and Faraday, and the readable ZL3b Voynich manuscript transcription. Voynich retains exact EVA tokens and locus links. Its CV patterns use EVA spelling. The phrase grammar applies to English.

The [King James Bible collection](../dist/bible.html) includes the complete Project Gutenberg text and all 66 books. The [full hypergraph](../dist/collections.html) draws all 1,657,590 distinct ordered 2–5-word relations in WebGL 2. Each relation has a hub and one spoke per word position, including repeats. [Book planes](../dist/collections.html?view=planes) draws every book’s hypergraph on its own plane. Violet bridges connect consecutive books that contain the same ordered sequence. **Relation detail** opens individual sequences and their evidence. **Browse all relations** pages through 42 at a time or jumps to a numbered position. The downloadable archive preserves every relation and its per-book counts. Multiple text uploads support the relation browser and document planes.

The Japanese samples are *The Spider’s Thread*, *The Nose*, and *Ten Nights of Dreams*. Japanese word boundaries use `Intl.Segmenter`. Word count includes repeated occurrences, also called tokens. Unique words count each spelling once.

```sh
node --test tests/*.test.mjs
node tools/run-samples.mjs
python3 tools/serve.py
```

The static site has no runtime APIs. [Licenses and sources](../dist/licenses.html) links to the full notices for the application, Compromise and its bundled dependencies, and the source editions for the sample corpora.

`tools/deploy-nfs.sh` deploys the committed `dist/` tree to the hosted demo.
