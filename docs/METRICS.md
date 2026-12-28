# Measurements from one offline rehearsal

**Run `walkthrough` · revision 3 · deterministic policy · local fixture.** This rehearsal does not satisfy the Meko requirement. There are no observed Meko timings or provider token counts in this package.

## Reproduce

From a fresh project folder with no prior run named `walkthrough`, execute the command used for the included recording.

```sh
node --import ./tests/offline.mjs src/cli.ts demo --run walkthrough
```

The preload blocks application fetch, outbound socket connections and DNS lookups, clears backend and provider settings, and propagates to the demo children. Compare `out/fixture/walkthrough/metrics.json` with [the saved measurements](../examples/metrics.json), [trace](../examples/trace.json), [journal](../examples/operations.ndjson) and [audit](../examples/audit.md). Timings, opaque hashes, session IDs and timestamps vary. The same run ID matters because record labels enter the text.

## Builder comparison

| Input | Lexical tokens | Chosen mapping | Clause check |
| --- | ---: | --- | --- |
| Full handoff and both source documents | 795 | Market X v2 order_ref → order_id | MX-C2 and MX-R1 |
| Selected context-search slice | 255 | Market X v2 order_ref → order_id | MX-C2 and MX-R1 |

Both variants include the same role instruction. The full version includes the sanitized ticket, L01 adapter attempts and both documents. The alternative contains selected search returns, including the Intake observation and standard. Neither variant receives the future replay events or the answer key in its decision prompt. A deterministic choice function checks the evidence, and a separate comparison checks its output and both citations against the expected fix. The artifact and knowledge calls used to verify that result are outside the prompt comparison.

One token here means a run of Unicode letters, numbers or underscores, or one other non-whitespace character. See `tokens` in `src/core.ts`. This measures local input length. No language model was billed. No inference savings, latency advantage, general accuracy or provider tokenizer equivalence can be inferred.

## Retrieval

Five fixed questions from [questions.json](../fixtures/questions.json) were issued after sign-off. A hit requires the exact target record marker in one of the first three returned items. A mention in conversation prose does not earn a hit. There were **4 hits in 5**.

| Question | Target | First three | Result |
| --- | --- | --- | --- |
| Why map order_ref to order_id instead of increasing retries on HTTP 422? | D01 | conversation, D01, F01 | Hit |
| Which decision skips the duplicate delivery of pay-a? | E02 | E02, E04, E06 | Hit |
| What happened when the two references disagreed? | E03 | E03, MX-R2, F02 | Hit |
| How was a pending capture handled? | E05 | E05, P01, conversation | Hit |
| Did we keep version 1 orders working? | E06 | MX-R4, Q01, S01 | **Miss** |

The local ranker scores normalized set overlap and recognizes explicit record IDs. None of the five questions supplies an ID. Single-character terms such as the digit 1 drop out of the ranker, so the version question loses a useful cue. E06 is still available by ID and its delivery passed. The score above keeps the miss. In live mode, result buckets may not be globally ranked. The adapter traverses memory, knowledge and conversation buckets in that order, retaining each bucket's returned order, and takes the first three. It does not invent a cross-bucket similarity score.

## Recovery and operation counts

The Builder process was terminated after E04. The new Reviewer needed **65.075 ms and seven local backend operations** to reconstruct the saved state and identify E05. The timer starts at Reviewer session construction and ends after verifying the recorded prefix, before completing the remaining work. It excludes process launch, further classification, sign-off and report generation. The operations were `context_search`, `memory_search`, `memory_get_all`, three `artifact_get` calls for ledger, packet and plan, then `knowledgebase_search` to verify F03.

| Session | Operations through conversation write | Elapsed ms | Lexical input | Lexical output |
| --- | ---: | ---: | ---: | ---: |
| Intake | 14 | 46.268 | 263 | 27 |
| Builder | 17 | 58.406 | 255 | 30 |
| Reviewer | 22 | 151.087 | 103 | 90 |

The 53 turn operations form a subset of the 80 entries in the journal, which also covers the three checkpoint commits, replay, and evaluation. All 13 choices matched the fixture reference, including the one mapping decision and twelve per-delivery decisions. Three synthetic orders were marked paid in the in-memory book. No external state changed.

A live run must be recorded separately using [the Meko checklist](MEKO.md). Recheck per-source failures and the five top-three lists. Keep misses in the report. The two-minute explanation is a demonstration target. No human comprehension study or timed user test was performed.
