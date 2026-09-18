'use strict';

function contains(region, address) {
  return BigInt(region.start) <= BigInt(address) && BigInt(address) < BigInt(region.end);
}

function classify(snapshot, address) {
  if (!address) return null;
  const mapping = snapshot.maps.find(m => contains(m, address));
  if (!mapping) return { label: BigInt(address) === 0n ? 'NULL · 未映射' : '未映射', address };
  const sections = snapshot.sections.filter(s => contains(s, address));
  let label = mapping.path === '[heap]' ? 'Heap · [heap]' :
    /^\[stack(?::\d+)?\]$/.test(mapping.path) ? 'Stack · ' + mapping.path :
    !mapping.path ? '匿名映射（用途未确定）' : mapping.path;
  if (sections.length) label = sections.map(s => s.name).join(' / ');
  return { label, address, mapping, sections };
}

function enrich(snapshot) {
  snapshot.maps.sort((a, b) => BigInt(a.start) < BigInt(b.start) ? -1 : BigInt(a.start) > BigInt(b.start) ? 1 : 0);
  snapshot.sections.sort((a, b) => BigInt(a.start) < BigInt(b.start) ? -1 : 1);
  snapshot.variables = snapshot.variables.map(v => ({ ...v,
    location: classify(snapshot, v.address), targetLocation: classify(snapshot, v.target) }));
  return snapshot;
}

function extractResponse(text, marker) {
  const start = text.indexOf(marker);
  const end = start < 0 ? -1 : text.indexOf(marker, start + marker.length);
  if (end < 0) return undefined;
  return JSON.parse(text.slice(start + marker.length, end));
}

module.exports = { contains, classify, enrich, extractResponse };
