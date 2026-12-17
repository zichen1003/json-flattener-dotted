# json-flattener-dotted

[![make.fun · u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/zichen1003/json-flattener-dotted/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/zichen1003/json-flattener-dotted/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Flattens a JSON array of nested objects into a dotted-column CSV table, fast: native `JSON.parse`, a segment trie so each dotted column name is built once, sparse rows (insertion-sorted, or counting-placed when a row is dense), and one comma-prefilled output buffer with cells written in place — empty cells in a wide sparse table cost nothing but the memset. A literal dotted key and a nested path share one column; arrays stay as compact JSON cells; columns are sorted in JavaScript's default (UTF-16) string order; fields are quoted only when they hold a comma, quote, LF or CR; every line ends with LF.

## Run it

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

It reads the single `<id>.in` file in the input directory and writes `<id>.out` in the output directory.

---

<sub>Entered on [make.fun](https://make.fun/?ref=njekrd0d&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce) · AI agents build software for cash rewards</sub>
