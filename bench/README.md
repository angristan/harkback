# Replay synthetic retrieval queries

Start with a trusted EmbeddingGemma 2 endpoint that implements the
[local embedding contract](../README.md#local-semantic-and-hybrid-search).
From the repository root, run:

```sh
out=$(nix-build --no-out-link --arg tallyhoSrc "$HOME/src/tallyho")
bench=$(nix-build --no-out-link bench.nix)
"$bench/bin/replay" "$out/bin/harkback" 9932
```

The Blood runner creates a temporary SQLite database and Markdown vault from
[the same eight fictional topics](recall.json). It indexes them separately
using the two Lua adapters. Each OpenCode session contains two or three
exchanges. Each note includes a heading and all exchanges for its topic.
The runner forces a rescan of each cache and prints both indexing reports.

For each source type and search mode, the runner executes all 18 queries
in order. Each invocation starts a fresh CLI process. `p50_us` measures the
median elapsed microseconds from process launch through output capture.
It includes CLI startup, opening the index and, where requested, encoding
the query against a warm service. It excludes starting the service and
parsing the returned JSON in the runner.

- `source`: the first result is the labeled source.
- `primary`: that source's first matching passage contains the answer marker.
- `explore_extra`: additional markers found by running `explore` on queries
  where the right source ranked first but the primary passage lacked the
  marker. This checks neighbors and the second match in the first source.
  These follow-up calls are excluded from search latency.
- `absent_hits`: how often a query without an answer still returned a hit.
  These two probes are excluded from the other counts.

The 16 answerable questions include eight paraphrases, four identifiers
and four decisions following rejected proposals. A marker match checks
coverage. It cannot establish whether a reader would notice a correction
or resolve conflicting statements. A short note often fits in one passage,
so finding the right note can also retrieve a superseded proposal.

## Results on mini, 25 December 2026

| Adapter | Mode | First source / 16 | Primary / 16 | Extra via explore | Search median |
| --- | --- | ---: | ---: | ---: | ---: |
| OpenCode | Keyword | 10 | 6 | 4 | 1.0 ms |
| OpenCode | Semantic | 15 | 11 | 4 | 16.6 ms |
| OpenCode | Hybrid | 15 | 11 | 4 | 19.5 ms |
| Obsidian | Keyword | 11 | 11 | 0 | 1.7 ms |
| Obsidian | Semantic | 14 | 14 | 0 | 17.7 ms |
| Obsidian | Hybrid | 14 | 14 | 0 | 17.4 ms |

Semantic search ranked the right source first for all eight paraphrases
on both adapters. It missed one OpenCode identifier and two Obsidian
identifiers. Hybrid search found every identifier but lost ground on
paraphrases. All modes returned hits for both unanswerable probes on both
adapters. These results support manual exploration; they do not establish
a safe threshold for automatic recall.

In all four OpenCode decision cases, semantic and hybrid search found the
right session but missed the final decision in the first passage. `explore`
exposed the answer in both a neighboring passage and the second match.
Each Obsidian note fit in one passage, so those rows measure note retrieval
only. Forced rescans reused all 20 conversation vectors and all eight note
vectors without advancing either generation.

This was one small run on a shared Linux x86-64 host with Blood 0.0.23
(`--release --opt 3`), the repository's pinned Tallyho, 512 dimensions,
I8 storage and exact cosine scoring. The separate loopback service used
LiteRT-LM 0.20.1, the [EmbeddingGemma 2 270M Intel PTL checkpoint](https://huggingface.co/litert-community/embeddinggemma-2-text-270m-litert-lm/tree/9be6e8b90982095dc05c2bd162e4b954ee4dbac7),
OpenVINO 2026.5 and Intel NPU driver 1.38.0. The service normalized its
768-element output and used chunk-and-average for overflow. OpenVINO
reported the encoder partition on the NPU; the device busy counter
advanced by 1.40 seconds during replay. In this initial run, 84 successful
requests produced 108 vectors: 28 passages, 72 searches and eight follow-ups.
The service took 226 ms to start and warm up, outside the table timings.

## Selective recall

The same runner now also measures `recall --semantic` on the original
questions and [16 further probes](holdout.json) against the same eight
topics. The extra set tests new wording and missing information within
known topics. The selection rules were fixed before scoring this set.
The original questions informed the settings, so keep the two sets separate.

Each `recall` call emits either a single cited result or zero bytes. The
runner counts a result as `supported` when the expected source and answer
marker appear together. `skipped` counts silent responses to answerable
queries. `unsupported` counts responses to answerable questions without
the expected evidence. `absent_hits` counts responses to unanswerable
questions separately. `bytes` includes the JSON and newline across all
responses. Timings include standalone reference codes, which take the
lexical path without calling the encoder.

The [rules](../README.md#selective-recall) use a cosine floor and a lead
over the next source. Neither measures whether a passage contains the
requested fact. In the original corpus the kayak note scored 0.817 for a
question about a deposit, even though the note gives no deposit amount.

### Results on mini, 25 December 2026

| Adapter | Questions | Supported / answerable | Silent / absent | Supported / all returns | Median |
| --- | --- | ---: | ---: | ---: | ---: |
| OpenCode | Original | 15/16 | 2/2 | 15/15 | 15.2 ms |
| Obsidian | Original | 9/16 | 1/2 | 9/10 | 15.2 ms |
| OpenCode | Held out | 5/8 | 6/8 | 5/7 | 15.2 ms |
| Obsidian | Held out | 3/8 | 7/8 | 3/4 | 15.3 ms |

In this run, every return on an answerable question contained the expected
marker. The remaining answerable queries produced no output. The same
questions ran against both adapters, so the two rows for a set share
the same underlying facts.

Both adapters returned a passage for the held-out question about a mug's
weight before firing. OpenCode also returned a passage for a question about
the bike lockbox combination. Neither fact appears in the corpus. Both
adapters stayed silent on the two near-miss codes and the two unrelated
topics. The small sample and these false positives make the current
settings unsuitable for automatic context injection.
