// Fast nested JSON flattener to dotted CSV.
//
// Strategy (correctness first, then speed):
//  - V8's native JSON.parse decodes the heavily \u-escaped input far faster
//    than any hand-written JS scanner, and it already yields exact string
//    values, canonical numbers and array values.
//  - One walk over the parsed rows registers every leaf column in a trie
//    keyed by single key segments, so the dotted name is built (and hashed)
//    only once per distinct path instead of once per cell. A name -> index
//    map makes a literal dotted key ("a.b") and a nested path (a -> b)
//    share one column, as the spec requires.
//  - Cells are converted to their final CSV text during the same walk
//    (strings escaped only when they hold , " LF or CR; arrays via
//    JSON.stringify; null as empty) and stored sparsely per row as
//    [columnIndex, text] pairs, with the total byte size accumulated.
//  - Column names are sorted with JavaScript's default string order
//    (UTF-16 code units). Each sparse row is insertion-sorted by final
//    column position (rows hold few cells); a dense row (many cells over
//    few columns, where insertion sort would go quadratic on shuffled
//    keys) is placed by counting into a reusable slot array instead.
//    Rows are then written into one Buffer pre-filled with commas: empty
//    cells cost nothing but the memset, and each present cell is written
//    at its computed offset. This avoids building a huge rope string and
//    flattening/encoding it afterwards.
//  - A field that needs quoting only for a comma/LF/CR (no quote inside)
//    is wrapped directly, skipping the replaceAll scan for doubled
//    quotes; that is the common case for comma-bearing text and for
//    arrays of numbers.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const file = readdirSync(inputDir)[0];
const data = JSON.parse(readFileSync(inputDir + '/' + file, 'utf8'));

const NEEDS_QUOTES = /[",\n\r]/;

const nameIndex = new Map(); // dotted name -> column index
const colNames = []; // column index -> dotted name
const rows = []; // per row: flat [columnIndex, cellText, ...]
let cellBytes = 0; // total UTF-8 bytes of all cell texts

// Trie node: { kids: Map<string, node> | null, col: column index or -1 }
const root = { kids: new Map(), col: -1 };
const path = []; // key segments on the way to the current node

function walk(obj, node, row) {
  for (const key in obj) {
    const value = obj[key];
    let child = node.kids.get(key);
    if (child === undefined) {
      child = { kids: null, col: -1 };
      node.kids.set(key, child);
    }
    const type = typeof value;
    if (type === 'object' && value !== null && !Array.isArray(value)) {
      // Nested plain object: flatten into dotted columns. An empty object
      // simply contributes no leaf, hence no column.
      if (child.kids === null) child.kids = new Map();
      path.push(key);
      walk(value, child, row);
      path.pop();
    } else {
      if (child.col < 0) {
        path.push(key);
        const name = path.join('.');
        path.pop();
        let idx = nameIndex.get(name);
        if (idx === undefined) {
          idx = colNames.length;
          nameIndex.set(name, idx);
          colNames.push(name);
        }
        child.col = idx;
      }
      let cell;
      if (type === 'string') {
        // Quote only when the text holds , " LF or CR; when it holds no
        // quote at all, wrapping is enough (no replaceAll scan).
        cell = NEEDS_QUOTES.test(value)
          ? value.indexOf('"') >= 0
            ? '"' + value.replaceAll('"', '""') + '"'
            : '"' + value + '"'
          : value;
        cellBytes += Buffer.byteLength(cell);
      } else if (type === 'number') {
        cell = '' + value; // same text JSON.stringify writes
        cellBytes += cell.length;
      } else if (type === 'boolean') {
        cell = value ? 'true' : 'false';
        cellBytes += cell.length;
      } else if (value === null) {
        cell = '';
      } else {
        // Array: compact JSON text, never flattened. It can contain a
        // comma or quote (then it needs CSV quoting) but never a literal
        // LF/CR, since JSON.stringify escapes those inside strings.
        // Check for a quote first: string/object arrays have one near the
        // start, and number arrays (comma but no quote) then skip the
        // replaceAll scan entirely. '[]' and '[7]' need no quoting.
        const text = JSON.stringify(value);
        cell =
          text.indexOf('"') >= 0
            ? '"' + text.replaceAll('"', '""') + '"'
            : text.indexOf(',') >= 0
              ? '"' + text + '"'
              : text;
        cellBytes += Buffer.byteLength(cell);
      }
      row.push(child.col, cell);
    }
  }
}

for (let i = 0; i < data.length; i++) {
  const row = [];
  rows.push(row);
  walk(data[i], root, row);
}

// Default sort: UTF-16 code-unit order, exactly as specified.
const sorted = [...colNames].sort();
const position = new Int32Array(colNames.length); // column index -> header slot
const header = new Array(sorted.length);
let headerBytes = 0;
for (let i = 0; i < sorted.length; i++) {
  position[nameIndex.get(sorted[i])] = i;
  const name = sorted[i];
  const field = NEEDS_QUOTES.test(name)
    ? name.indexOf('"') >= 0
      ? '"' + name.replaceAll('"', '""') + '"'
      : '"' + name + '"'
    : name;
  header[i] = field;
  headerBytes += Buffer.byteLength(field);
}

const ncols = colNames.length;
// Per line, commas + LF take ncols bytes (or just the LF when there are
// no columns at all); cell/header bytes come on top of that.
const lineBase = ncols > 0 ? ncols : 1;
const buf = Buffer.alloc(
  headerBytes + lineBase + rows.length * lineBase + cellBytes,
  44, // ','
);

let offset = 0;
for (let i = 0; i < header.length; i++) {
  offset += buf.write(header[i], offset);
  offset++; // step over the pre-filled comma
}
if (ncols > 0) {
  buf[offset - 1] = 10; // last separator slot becomes the header LF
} else {
  buf[0] = 10;
  offset = 1;
}

// Lazily allocated slot array for dense rows (see below); stays null when
// every row is sparse, so sparse tables pay nothing for it.
let slots = null;

for (const row of rows) {
  const pairs = row.length / 2;
  if (pairs > 16 && pairs * pairs > 4 * ncols) {
    // Dense row: keys arrive in random order, so insertion sort would be
    // quadratic in the cell count. Counting placement is O(ncols + cells):
    // drop each pair's index into its column slot, then sweep the slots in
    // column order, resetting each used slot for the next row. A row never
    // holds two cells for one column, so slots never collide.
    if (slots === null) slots = new Int32Array(ncols).fill(-1);
    for (let i = 0; i < row.length; i += 2) slots[position[row[i]]] = i;
    let prev = -1;
    let cursor = offset;
    for (let p = 0; p < ncols; p++) {
      const i = slots[p];
      if (i < 0) continue;
      slots[p] = -1;
      cursor += prev < 0 ? p : p - prev;
      cursor += buf.write(row[i + 1], cursor);
      prev = p;
    }
    const lineEnd = cursor + (ncols - 1 - prev) + 1;
    buf[lineEnd - 1] = 10;
    offset = lineEnd;
    continue;
  }
  // Insertion sort the sparse pairs by final column position.
  for (let i = 2; i < row.length; i += 2) {
    const idx = row[i];
    const cell = row[i + 1];
    const p = position[idx];
    let j = i - 2;
    while (j >= 0 && position[row[j]] > p) {
      row[j + 2] = row[j];
      row[j + 3] = row[j + 1];
      j -= 2;
    }
    row[j + 2] = idx;
    row[j + 3] = cell;
  }
  let prev = -1;
  let cursor = offset;
  for (let i = 0; i < row.length; i += 2) {
    const p = position[row[i]];
    // Skip the empty cells before this one: their commas are pre-filled.
    cursor += prev < 0 ? p : p - prev;
    cursor += buf.write(row[i + 1], cursor);
    prev = p;
  }
  const lineEnd =
    cursor + (prev < 0 ? (ncols > 0 ? ncols - 1 : 0) : ncols - 1 - prev) + 1;
  buf[lineEnd - 1] = 10;
  offset = lineEnd;
}

const outName = file.endsWith('.in') ? file.slice(0, -3) + '.out' : file + '.out';
writeFileSync(outputDir + '/' + outName, buf);
