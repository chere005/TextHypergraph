export function occurrenceStrength(count, peak) {
  return count > 1 && peak > 1 ? Math.min(1, Math.log(count) / Math.log(peak)) : 0;
}

export function packGraphFrequencies(words, hubCounts) {
  const weights = new Uint8Array(words.length + hubCounts.length);
  const wordPeak = words.reduce((peak, [, count]) => Math.max(peak, count), 1);
  const hubPeak = hubCounts.reduce((peak, count) => Math.max(peak, count), 1);
  for (let index = 0; index < words.length; index++) {
    weights[index] = Math.round(255 * occurrenceStrength(words[index][1], wordPeak));
  }
  for (let index = 0; index < hubCounts.length; index++) {
    weights[words.length + index] = Math.round(255 * occurrenceStrength(hubCounts[index], hubPeak));
  }
  return weights;
}
