# Text Hypergraph

A tool that turns English, Japanese and Voynich text into ordered hypergraphs, so you can trace neighbouring words and explore spelling and syntax patterns. It runs entirely in your browser.

[Open the hosted demo](https://seancheren.com/text/).

## Platforms

- Any modern browser

## Key features

- Graphs of every two- to five-word sequence, keeping order and repeats.
- 3D views you can orbit, with cluster, shell, layer and lattice layouts.
- Search by letter shape, such as consonant and vowel patterns.
- English syntax trees and part-of-speech patterns.
- Sample texts included, up to the whole King James Bible drawn in WebGL.
- Paste or upload your own text; export everything as JSON.

## Tech stack

- Plain JavaScript modules, HTML and CSS; no framework and no build step.
- WebGL 2 for the large graphs, web workers for the heavy counting.
- [Compromise](https://github.com/spencermountain/compromise) for English tagging, `Intl.Segmenter` for Japanese words.
- A static site: there is no server API.

## Building

Nothing to build: `dist/` is the site.

```sh
python3 tools/serve.py           # serve it locally
node --test tests/*.test.mjs     # tests
node tools/run-samples.mjs       # recompute the sample results
```

## Documentation

- [docs/GUIDE.md](docs/GUIDE.md): the analysis in detail, corpus runs and the sample texts.
- [Licenses and sources](dist/licenses.html)
