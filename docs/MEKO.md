# Live Meko verification and submission gates

**No Meko call or submission was made for this package.** The default offline mock is a fixture rehearsal only. It does not satisfy the Meko requirement. There are two separate choices. The model can remain scripted while the backend makes real MCP calls. A scripted model does not turn a file-backed rehearsal into Meko evidence.

## Before any real run

1. Confirm registration, entry rules, allowed reuse, employer policy, free access, retention, quotas and visibility with the organizer and operator. Stop if payment or a card would be required. Use an existing empty, isolated test datapack on the confirmed free allocation. Rehearse offline to conserve quota.
2. Use an owner or maintainer account with read and write access for documents, artifacts and promotions. Keep the same account, datapack and run ID across roles. For local mode, separately confirm organizer acceptance. No Meko installer is included or run.
3. Set `RELAY_BACKEND` to `cloud` or `local` in the operator's process environment. Inject `MEKO_API_KEY` and `MEKO_DATAPACK_ID` through a private environment mechanism. Prefer a datapack ID. Leave `MEKO_MCP_URL` unset for the built-in endpoint. Cloud is `https://mcp.mekodata.ai/mcp`. Local is `http://127.0.0.1:7777/mcp` with the local token in the same variable. No credential prompting, dotenv loader or browser auth exists.
4. Run `node src/cli.ts doctor`. In a shell that already uses an environment proxy, the equivalent command is `node --use-env-proxy src/cli.ts doctor`. Check the selected mode and look for `"matched": true`. Keep the printed catalog of tool and field names private.
5. Do not use an unreviewed live export in a public demo. The context layer can contain other private materials. Use only the supplied synthetic files and a clean pack.

### What doctor checks

After initialization and tool discovery, doctor matches the configured ID or exact name against `datapack_list`. It then asks `datapack_search` for that exact name and verifies both the ID and name. It follows search cursors until it finds the pair or exhausts the results, with a limit of 20 pages. An ambiguous name, incomplete list, unusable cursor or malformed reply stops the check. An oversized account can still hit the server's `too_many_datapacks` limit on the initial list.

When the tool schema advertises `conversation_id`, doctor supplies one fresh UUID for the check. It never calls `conversation_create` or a write tool. A match confirms visibility through both lookups. Write permissions, indexing, portal attribution and the first cold context search remain separate checks.

On failure, stderr identifies the stage and shows a bounded **Tool result shape** with recognized field names, types and counts. Other field names are counted. If a failure precedes a tool reply, the shape is unavailable. No raw reply, request header, datapack value, or remote message is needed for this diagnostic. Stop and review the tool schema and the diagnostic before proceeding. The deployed schemas take precedence over the public reference.

## One conversation per live run

Keep the same operator, backend, exact datapack selector, `--run` and private `RELAY_HOME` (default working directory) for all stages. Use a separate home for each operator. Avoid changing from a datapack name to an ID mid-run. The default fixture workflow remains unchanged.

After the Lens accepts the ticket, a fresh run should log `conversation_create OK`, `memory_search OK`, then `memory_get_all OK`. The client uses a stable `session_id` derived from the project, backend, datapack selector and run. Meko returns the conversation ID. Subsequent commands use that returned ID, including checkpoint reads, context and knowledge searches, writes, and confirmed promotion. The CLI keeps only these two identifiers in `.relay/conversations/<session_id>.json`. Keep this file private. Each role still gets a separate session UUID and each saved turn has a separate message seed.

If the file is missing, Intake can reconnect using the same key. Later commands can recover the thread using `conversation_list` when available without an ID. The lookup requires a unique matching owner and exact generated title. A missing or ambiguous result stops the command. Without a usable listing, Builder and Reviewer can reconnect via the same deduplication key. On a server requiring IDs for initial reads, preview and audit require the original home if lookup is unavailable. They never create a thread. Doctor keeps its own read-only lookup ID.

If a call fails after opening the thread, an empty conversation or partial remote writes may remain. Check the run in Meko before retrying. An existing committed checkpoint still blocks duplicate Intake. Never retry an ambiguous write automatically.

## Real MCP walkthrough after verification

The next commands **write to Meko** when explicitly selected. Use a fresh run ID for each full attempt. An incomplete packet should be rejected locally, with no operation journal or context writes.

```sh
node src/cli.ts intake --run live07 --incomplete
node src/cli.ts intake --run live07
node src/cli.ts builder --run live07 --pause
```

Check the named checkpoint, stop the Builder with Ctrl+C, then preview F03. The operator should see only the checked field mismatch and its evidence.

```sh
node src/cli.ts promote --run live07 --id F03
```

The preview shows the exact memory and its non-secret memory ID. Promotion moves the private memory to shared knowledge for every datapack member. If the operator approves, repeat the preview command with `--confirm` followed by that exact **memory ID**. No credentials are passed on the command line. A changed or missing private row stops approval. Wait for indexing before the Reviewer. If the fact remains private, the Reviewer uses the ledger and records that limitation.

```sh
node src/cli.ts resume --run live07
node src/cli.ts promote --run live07 --id V01
```

V01 is eligible only after the Reviewer has approved the simulation. Preview and confirm it by the same procedure if appropriate. Then run the read-only inspections.

```sh
node src/cli.ts audit --run live07 --explain D01
node src/cli.ts replay --run live07
node src/cli.ts metrics --run live07
```

In the Meko portal, locate the run conversation and check each role’s turn, the first memory search, shared fact lookup, memory writes, promotion, packet and plan versions, and trace attribution. Compare the ID on each saved turn in the exported ledger with the portal. Check tool order and outcomes against the CLI journal. Record a live walkthrough only after this succeeds. Do not use the sample timestamps, offline counters or mock screens as proof.

### Optional local model

The default uses no LLM. For an already available, free, operator-controlled OpenAI-compatible loopback model, `builder --local-model` additionally requires a bounded mapping selection and the two clause IDs to agree with the validated evidence. `audit --local-selector` can reorder the cited evidence without adding any. Both are disabled in the offline rehearsal, use `LLM_MODEL` and `LLM_API_KEY` from the environment, and contact only `http://127.0.0.1:11434/v1/chat/completions`. The agent host owns MCP tool access. No external provider, model install or free-form tool execution is configured. A real model was not exercised. The metrics compare only the deterministic policy.

### Stop conditions

- Discovery or scope mismatch, unrecognized upload form, unavailable shared record, partial promotion or ambiguous network error. Check the remote state before any retry. A successful upload alone does not prove indexing or trace visibility.
- Access still unresolved by the spec's 28 December gate. Escalate entry viability before additional feature work. Preserve the offline package as a rehearsal.
- The spec targets submission by the evening of **16 January 2027 IST**. Reconfirm the official cutoff and rules in the portal. The public page lists 17 January 2027 at 11:59 PM PT, corresponding to 18 January at 1:29 PM IST. Confirm the submission form, prior-work rules, acceptable local/cloud evidence, company disclosure and video permissions separately.
- Before submitting, verify a public repository, a captioned video under five minutes and proof of real Meko usage. Check links signed out. Keep the datapack and artifacts available for judging. Neither publishing nor submission is automated here.

Sources consulted for the integration design include the [official challenge and expanded Theme 07](https://www.hackerearth.com/lp/challenges/contextcon), [MCP tool reference and quotas](https://docs.mekodata.ai/reference/mcp-server/), [Meko routing](https://docs.mekodata.ai/llms.txt) and [AMP requirements](https://docs.mekodata.ai/use-meko/amp/).
