# Text Hypergraph

A browser-local tool for turning English text and Voynich EVA into ordered hypergraphs, tracing adjacent words, and exploring spelling patterns and English syntax.

## Analysis

- Graphs preserve order, repeated words, and source offsets. The default counts every two- through five-word window within a sentence. Identical sequences share a relation.
- Use **Rotate** or Shift-drag to orbit the graph. The arrow keys rotate while Rotate is active. **Front** restores the flat view, and **Frame selection** fits a word or a trace.
- **Layout** presets arrange the same connections as force-directed clusters, frequency-ranked rings, layers, or a grid. Layers group words by frequency and separate pattern hubs from members in a pattern graph.
- CV uses written English letters, with A E I O U as vowels and Y as a consonant. Each whitespace-separated pattern describes one word. `?` matches one letter of either class. `*` matches any number.
- Letter presets follow the selected format. English syntax has tree presets. Both fill the editable pattern and run the search.
- Walks follow attested adjacent pairs. Evidence shows whether the complete sequence occurs. A recombined walk keeps attested steps and has no full-sequence match.
- Syntax uses Compromise POS tags and a local phrase grammar. `S(NP,VP)` matches a sentence with those exact ordered children. Bare labels match subtrees by type, and `*` matches any label. Fragment and partial parses remain visible.
- Exported JSON includes the graph, source text, token offsets, and sentence spans.

## Corpus runs

Select a count to browse its full results. **Observed windows** are individual source occurrences in text order. **Ordered relations** group identical sequences and open every occurrence. The **CVC** shortcut filters the complete vocabulary by letter shape. Each list can be searched or downloaded as JSON.

The English **Observed patterns** catalog reports the node and its immediate children in order. Open a pattern to browse its occurrences, or use **Custom search** for nested patterns. **Compare** shows raw counts and normalized rates and can use one corpus as a reference.

**Pattern graphs** opens word shapes, 2–5-word shape sequences, English syntax productions, and English part-of-speech sequences. Each diamond represents one distinct ordered pattern. Members are shared vertices, and the numbered spokes on a selected pattern retain order and repeats. Select a member to filter the list, or open a pattern to inspect source examples. The graph shows a configurable number of matching patterns while the list and JSON contain the complete results.

The [sample manifest](dist/data/samples.json) records editions and coverage. The [run results](dist/data/runs.json) are computed from those exact files. They cover an original short sample, complete public-domain fiction, Longfellow's *Inferno*, the KJV *Ecclesiastes*, excerpts from Darwin and Faraday, and the readable ZL3b Voynich manuscript transcription. Voynich retains exact EVA tokens and locus links. Its CV patterns use EVA spelling. The phrase grammar applies to English.

```sh
node --test tests/*.test.mjs
node tools/run-samples.mjs
python3 -m http.server 8782 --bind 127.0.0.1 --directory dist
```

The static site has no runtime APIs. The bundled English tagger is licensed under the MIT license. [Compromise](https://github.com/spencermountain/compromise)
