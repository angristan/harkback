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

For each source type and retrieval mode, the runner executes all 18 queries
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
advanced by 1.40 seconds during replay. The 84 successful requests
produced 108 vectors: 28 passages, 72 searches and eight follow-ups.
The service took 226 ms to start and warm up, outside the table timings.
