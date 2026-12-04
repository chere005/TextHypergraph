export function indexCollectionArchive(text) {
  const headerEnd = text.indexOf('\n');
  const header = JSON.parse(text.slice(0, headerEnd));
  const total = header.totals.relations;
  const offsets = new Uint32Array(total + 1);
  let start = headerEnd + 1;
  for (let index = 0; index < total; index++) {
    offsets[index] = start;
    const end = text.indexOf('\n', start);
    if (end < start) throw new Error('The collection archive is incomplete.');
    start = end + 1;
  }
  offsets[total] = start;
  if (start !== text.length) throw new Error('The collection archive has an inconsistent relation count.');

  return {
    page(offset, limit) {
      const relations = [];
      for (let index = offset; index < Math.min(offset + limit, total); index++) {
        const [ids, count, counts] = JSON.parse(text.slice(offsets[index], offsets[index + 1]));
        const members = ids.map(id => header.nodes[id][0]);
        relations.push({ pattern:members.join(' '), members, count, counts, documents:counts.length, examples:[] });
      }
      return { offset, total, relations };
    },
  };
}
