export function sourceLink(title, url) {
  const link = document.createElement('a');
  link.textContent = title;
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

export function facsimileLink({ folio, locus, position }) {
  const args = { folio, locus };
  if (position) args.position = position;
  const label = position ? `${locus} · word ${position}` : locus;
  return sourceLink(label, 'http://127.0.0.1:8769/facsimiles?' + new URLSearchParams(args));
}
