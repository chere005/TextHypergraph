import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const data = new URL('../dist/data/', import.meta.url);
const download = 'bible/kjv-gutenberg-10.txt';
const snapshot = await readFile(new URL(download, data));
const original = snapshot.toString('utf8').replace(/\r\n?/g, '\n');
const oldHeading = 'The Old Testament of the King James Version of the Bible';
const newHeading = 'The New Testament of the King James Bible';
const numberedBooks = [
  'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth',
  '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra', 'Nehemiah',
  'Esther', 'Job', 'Psalms', 'Proverbs', 'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah',
  'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos', 'Obadiah', 'Jonah', 'Micah',
  'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah', 'Malachi',
  'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians', '2 Corinthians',
  'Galatians', 'Ephesians', 'Philippians', 'Colossians', '1 Thessalonians', '2 Thessalonians',
  '1 Timothy', '2 Timothy', 'Titus', 'Philemon', 'Hebrews', 'James', '1 Peter', '2 Peter',
  '1 John', '2 John', '3 John', 'Jude', 'Revelation',
];

const contentsStart = original.indexOf('\n' + oldHeading + '\n');
const bodyStart = original.indexOf('\n' + oldHeading + '\n', contentsStart + 1);
const testamentBoundary = original.indexOf('\n' + newHeading + '\n', bodyStart);
const bodyEnd = original.indexOf('\n*** END OF THE PROJECT GUTENBERG EBOOK', testamentBoundary);
if (!(contentsStart > 0 && bodyStart > contentsStart && testamentBoundary > bodyStart && bodyEnd > testamentBoundary)) {
  throw new Error('The Gutenberg #10 contents or testament headings are missing.');
}

const sourceHeadings = original.slice(contentsStart, bodyStart).trim().split(/\n+/)
  .filter(heading => heading !== oldHeading && heading !== newHeading);
if (sourceHeadings.length !== numberedBooks.length) throw new Error('Expected all 66 book headings.');

let searchStart = bodyStart;
const boundaries = sourceHeadings.map(heading => {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The index headings sit after full book breaks. Samuel’s alternate titles occur inside headings.
  const afterBreak = new RegExp(`\\n{4,}(${escaped})\\n`, 'g');
  afterBreak.lastIndex = searchStart;
  const match = afterBreak.exec(original);
  if (!match || match.index >= bodyEnd) throw new Error(`Missing book heading: ${heading}`);
  searchStart = afterBreak.lastIndex;
  return { heading, start: searchStart - heading.length - 1, textStart: searchStart };
});

const url = 'https://www.gutenberg.org/ebooks/10';
const edition = 'King James Bible';
const format = new Intl.NumberFormat('en-US');
let chapters = 0;
let verses = 0;
const books = boundaries.map(({ heading, textStart }, index) => {
  const name = numberedBooks[index];
  const newTestament = textStart > testamentBoundary;
  if (newTestament !== (index >= 39)) throw new Error(`Book in wrong testament: ${name}`);
  const next = boundaries[index + 1]?.start ?? bodyEnd;
  const end = next > testamentBoundary && !newTestament ? testamentBoundary : next;
  const body = original.slice(textStart, end).replace(/\n+\*\*\*\s*$/, '');
  const references = [...body.matchAll(/(?<!\S)(\d+):(\d+)\s+/g)];
  if (!references.length) throw new Error(`No verses found in ${name}.`);

  let lastChapter = 0;
  let lastVerse = 0;
  const lines = [];
  for (const [verseIndex, marker] of references.entries()) {
    const chapter = Number(marker[1]);
    const verse = Number(marker[2]);
    if (chapter === lastChapter + 1 && verse === 1) {
      if (lastChapter) lines.push('');
    } else if (chapter !== lastChapter || verse !== lastVerse + 1) {
      throw new Error(`Missing or misnumbered verse in ${name} at ${chapter}:${verse}.`);
    }
    const nextMarker = references[verseIndex + 1]?.index ?? body.length;
    const text = body.slice(marker.index + marker[0].length, nextMarker).trim().replace(/\s+/g, ' ');
    if (!text) throw new Error(`Empty verse in ${name} at ${chapter}:${verse}.`);
    lines.push(text);
    lastChapter = chapter;
    lastVerse = verse;
  }

  chapters += lastChapter;
  verses += references.length;
  const slug = name.toLowerCase().replace(/ /g, '-');
  return { text: lines.join('\n') + '\n', sample: {
    id: `bible-${slug}`, title: `${name} · ${edition}`, book: name,
    author: 'King James Version translators', category: 'Scripture',
    testament: newTestament ? 'New Testament' : 'Old Testament', sourceTitle: heading,
    description: `Complete book from Project Gutenberg #10. ${format.format(lastChapter)} ${lastChapter === 1 ? 'chapter' : 'chapters'} and ${format.format(references.length)} verses.`,
    chapters: lastChapter, verses: references.length, url, file: `bible/${slug}.txt`,
    license: 'Public domain in the United States',
  } };
});

if (chapters !== 1189 || verses !== 31102) throw new Error(`Incomplete edition: ${chapters} chapters and ${verses} verses.`);
await Promise.all(books.map(({ text, sample }) => writeFile(new URL(sample.file, data), text)));
const manifest = {
  title: 'The King James Version of the Bible', url, source: `${url}.txt.utf-8`, download,
  sha256: createHash('sha256').update(snapshot).digest('hex'), chapters, verses,
  samples: books.map(({ sample }) => sample),
};
await writeFile(new URL('bible.json', data), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Verified ${books.length} books, ${chapters} chapters, and ${verses} verses.`);
