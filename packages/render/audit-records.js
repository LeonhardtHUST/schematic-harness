import { readFileSync } from 'node:fs';
import { canonicalLogicType } from '../core/logic-styles.js';
import YAML from 'yaml';

// Our own audit notes (no standard text or figures). Optional at runtime: an install
// without the docs directory simply reports no records.
function indexRecords(records) {
  if (!Array.isArray(records)) return null;
  const ids = new Set();
  const byElement = new Map();
  for (const record of records) {
    const { id, our_element: element } = record ?? {};
    if (
      typeof id !== 'string' ||
      !id.length ||
      id.trim() !== id ||
      ids.has(id) ||
      typeof element !== 'string' ||
      !element.length ||
      element.trim() !== element
    )
      return null;
    ids.add(id);
    if (!byElement.has(element)) byElement.set(element, []);
    byElement.get(element).push(id);
  }
  for (const links of byElement.values()) links.sort();
  return byElement;
}

let cache;
function loadIndex() {
  if (cache !== undefined) return cache;
  try {
    const text = readFileSync(
      new URL('../../docs/standards-audit/glyph-records.yaml', import.meta.url),
      'utf8',
    );
    const doc = YAML.parse(text);
    cache = doc?.schema_version === 'glyph-audit/1.0' ? indexRecords(doc.records) : null;
  } catch {
    cache = null;
  }
  return cache;
}

/** Record ids that describe one IR component type, or null when unknown/unavailable. */
export function auditRecordIds(type, records) {
  if (typeof type !== 'string') return null;
  const index = records === undefined ? loadIndex() : indexRecords(records);
  const ids = index?.get(canonicalLogicType(type));
  return ids ? [...ids] : null;
}
