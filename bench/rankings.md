# Which sessions did the top five cover on LoCoMo?

On 1,297 English questions, Harkback's [default hybrid weights](../docs/search.md#hybrid-search)
retrieved every annotated session **973 times (75.0%)**, versus
**886 (68.3%)** in MemPalace's published hybrid rankings.
**Single-session questions accounted for 84 of the 87 net gains.**
Giving vector search eight times the keyword weight reversed the result.

| Session ranking | Any@1 | Any@5 | All@5 | One required (1,012) | Two to five required (273) |
| --- | ---: | ---: | ---: | ---: | ---: |
| MemPalace raw | 326 | 651 | 506 | 467 | 39 |
| mnem | 521 | 927 | 770 | 713 | 57 |
| MemPalace hybrid | 674 | 1,052 | 886 | 819 | 67 |
| Harkback `1:1` | 833 | 1,138 | 973 | 903 | 70 |
| Harkback `1:8` | 614 | 1,012 | 849 | 791 | 58 |
| Harkback `1:8`, eight collections | 611 | 1,007 | 852 | 794 | 58 |

**Any** credits a question if at least one required session appears.
**All** requires every session containing a labeled turn. The last two
columns split All@5 by the number required. Twelve more questions
require six or more sessions. We kept them in the denominator.

Against MemPalace hybrid, `1:1` gained 176 and lost 89 on All@5.
Net gains by history were **+1, −4, +15, +20, +11, +20, +11, +13**.
That is +6.71 percentage points (95% [grouped interval](messages.md#check-the-paired-outcomes)
+3.01 to +10.27, two-sided sign-flip *p* = 0.0234).
Counting identical questions once per history gave 962 vs 877 of 1,286.
On questions requiring two to five sessions the split was much closer:
36 gains and 33 losses. At `1:8`, across all questions, Harkback gained
148 and lost 185.

## What the comparison measures

We rescored released session IDs on the same [eight histories](multilingual.md#locomo).
Of 1,986 questions we excluded 304 in the two development histories,
375 in category five and ten with unresolved evidence. The systems
use different encoders and representations. We didn't rerun the other
systems or tune them for this comparison.

- [Harkback](https://github.com/angristan/harkback/tree/28460166c795f7c649f5addbd28453bcb400024c)
  used `find-hybrid` with [EmbeddingGemma 2](multilingual.md#encoders)
  on both speakers' text, without names as prefixes. Each history had
  its own index, using one collection unless indicated. Eight collections
  split each history by session ID with seed `a`. Six rejected queries
  scored zero in each setting.
- MemPalace [joins speaker-prefixed turns](https://github.com/MemPalace/mempalace/blob/61d02e10fe23ce102b11c64fff91f50da55f5dd7/benchmarks/locomo_bench.py#L152-L178).
  We checked question text, sample IDs, categories and evidence in all
  1,986 rows of both [raw](https://github.com/MemPalace/mempalace/blob/61d02e10fe23ce102b11c64fff91f50da55f5dd7/benchmarks/results_locomo_raw_session_top10_20260414_1634.json)
  and [hybrid](https://github.com/MemPalace/mempalace/blob/61d02e10fe23ce102b11c64fff91f50da55f5dd7/benchmarks/results_locomo_hybrid_session_top10_20260414_1649.json).
  We took the first five entries of each top ten. Running at five can
  change [hybrid candidate depth](https://github.com/MemPalace/mempalace/blob/61d02e10fe23ce102b11c64fff91f50da55f5dd7/benchmarks/locomo_bench.py#L884-L945).
  MemPalace reports the fraction of target sessions found.
- [mnem](https://github.com/Uranid/mnem/blob/2a8a36985dbcf107378a76daeeef7154691220e7/benchmarks/results/v0.1.0/jsonl/locomo-session.jsonl)
  [takes the maximum turn score per session](https://github.com/Uranid/mnem/blob/2a8a36985dbcf107378a76daeeef7154691220e7/crates/mnem-bench/src/score/locomo.rs#L122-L180).
  We matched all 1,977 retained rows by history, ordinal, category and
  target sessions. Its file omits question text, so we couldn't verify
  the wording.

This is an exploratory comparison. We had already used these histories
to [compare weights and develop the ranking](multilingual.md#when-keyword-and-vector-search-choose-different-passages).
The intervals describe variation across just eight histories. Finding
the sessions also leaves work for the reader: at `1:1`, only **670** of
the 973 complete results showed every labeled message in full. Keeping
search and [exploring](reading.md) raised that to 879.

## Check the counts without an encoder

Save the original [LoCoMo-10](selection.md#evidence-retrieval) file, both
MemPalace JSON files and mnem's JSONL file linked above. Set `loc`,
`raw`, `hybrid` and `mnem` to their paths. Run from the checkout with Bun.

Each [Harkback row](results/locomo.json) starts with the zero-based
question position across all ten histories before exclusions. The
remaining arrays give the numeric suffixes of `session_N` in rank order
for each entry in `methods`. An empty list records a rejected query.
The last method, `1:8/8/a`, uses eight collections.

```sh
bun -e '
  import assert from "node:assert/strict"
  import { locomo } from "./bench/locomo-data"
  import { paired } from "./bench/paired"
  const [loc, raw, hybrid, mnem] = Bun.argv.slice(1)
  const data = await locomo(loc)
  const mem = await Promise.all([raw, hybrid].map(f => Bun.file(f).json()))
  const turns = (await Bun.file(mnem).text()).trim().split("\n").map(line => JSON.parse(line))
  const categories = ["", "single-hop", "multi-hop", "open-domain", "temporal", "common-sense"]
  const { methods, rows } = await Bun.file("bench/results/locomo.json").json()
  const results = [...methods, "raw", "hybrid", "mnem"].map(name =>
    ({ name, first: 0, any: 0, all: [], one: 0, several: 0 }))
  const histories = []
  let i = 0, j = 0, k = 0
  for (const [h, { sample_id, conversation, qa }] of data.entries()) {
    const source = new Map(Object.entries(conversation).flatMap(([s, ts]) =>
      Array.isArray(ts) ? ts.map(t => [t.dia_id, s]) : []))
    const group = []
    for (const q of qa) {
      const index = i++
      for (const list of mem) {
        const r = list[index]
        assert.deepEqual([r.sample_id, r.question, r.category, r.evidence],
          [sample_id, q.question, q.category, q.evidence])
      }
      const target = new Set(q.evidence.map(id => source.get(id)).filter(Boolean))
      if (!target.size) continue
      const t = turns[j]
      assert.equal(t.qid, `${sample_id}#${j}`)
      assert.equal(t.qtype, categories[q.category])
      assert.deepEqual(new Set(t.gold), target)
      j++
      if (h < 2 || q.category === 5 || q.evidence.some(id => !source.has(id))) continue
      group.push(index)
      const [position, ...ids] = rows[k++]
      assert.equal(position, index)
      assert.equal(ids.length, methods.length)
      const orders = ids.map(xs => xs.map(x => `session_${x}`))
      orders.push(...mem.map(list => list[index].retrieved_ids.slice(0, 5)), t.top5)
      for (const [m, hits] of orders.entries()) {
        const r = results[m]
        r.first += Number(target.has(hits[0]))
        r.any += Number(hits.some(id => target.has(id)))
        if (![...target].every(id => hits.includes(id))) continue
        r.all.push(index)
        if (target.size === 1) r.one++
        else r.several++
      }
    }
    if (group.length) histories.push(group)
  }
  assert.deepEqual([i, j, k, histories.length], [1986, 1977, 1297, 8])
  assert.deepEqual([mem[0].length, mem[1].length, turns.length, rows.length], [i, i, j, k])
  console.table(results.map(r => ({ ...r, all: r.all.length })))
  const reference = results.find(r => r.name === "hybrid")
  for (const r of results.slice(0, methods.length)) {
    console.log(r.name, paired(histories, r.all, reference.all))
  }
' "$loc" "$raw" "$hybrid" "$mnem"
```

To rerun Harkback, use the [LoCoMo replay](reading.md#run-the-read-comparison)
without `--pool`. For one collection omit `--collections` and
`--partition-seed`. Set `--weights` explicitly. The `find-hybrid` fields
`sourceFirst`, `sourceAny` and `sourceAll` give the first three counts.
