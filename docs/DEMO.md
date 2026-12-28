# Show Your Work · 4 minutes 40 seconds

**Rehearsal script, not a recorded video.** The default offline mock uses synthetic fixtures and does not satisfy the Meko requirement. The script below can be rehearsed without internet. Use a fresh run called `stage07`. Leave the data-mode label visible.

For an official recording, first follow [MEKO.md](MEKO.md) on an authorized free pack. Use the real MCP backend, the same scripted roles, actual tool names and the actual portal evidence. Do not pass off the static example as a live datapack. Never film environment variables, authorization headers, signed upload details or private account screens. Record in 1080p with captions and clear narration. Leave music out. Disclose any cut made to remove an indexing wait.

## 0:00–0:30 · Start with the decision

**Show** the synthetic ticket, then the two entries in `fixtures/adapter-log.json`.

**Say** “I’m Vishesh Ved. In integration work, the most expensive handoff can be a missing explanation. In this fictional market, a payment has gone through, but the order still looks unpaid. An earlier note says to retry. Before we make a second attempt, can we prove what went wrong?”

**State the mode.** For rehearsal say “This is a scripted offline rehearsal with synthetic data.” For a verified live recording say “These are scripted roles. I’m showing the calls and saved work in this Meko datapack.” Show the actual datapack and verified tool list only in that recording.

## 0:30–1:10 · Reject the incomplete packet

```sh
node src/cli.ts intake --run stage07 --incomplete
node src/cli.ts intake --run stage07
```

**Show** the two missing fields and the count of locally removed email addresses. On Meko, open the stored Intake conversation and both indexed source documents.

**Say** “The first packet leaves out who is affected and how to roll back. The Lens refuses it before sharing. The corrected handoff separates an observation from a hypothesis. It also leaves one explicit question. Can we replay these deliveries without recording the same payment twice?”

## 1:10–2:00 · Start the Builder cold

```sh
node src/cli.ts builder --run stage07 --pause
```

**Show** `context_search`, the Builder session, D01, X01 and the checkpoint at four deliveries.

**Say** “The Builder has no previous chat. Its first query asks for the incident and governing rules. The gateway sent the order number using a new field. The receiver still expected the old field. That explains both 422 responses. The Builder proposes a narrow translation for version two, preserves the old format and records why automatic retries are a dead end.”

## 2:00–2:50 · End the process and resume

After `PAUSED AFTER CHECKPOINT` press Ctrl+C. In a real pack, preview and explicitly confirm F03 as described in [MEKO.md](MEKO.md), then wait for shared indexing. Open a fresh shell with the same backend configuration.

```sh
node src/cli.ts resume --run stage07
node src/cli.ts replay --run stage07
```

**Show** the actual timer, operation count and E05. On Meko, show the shared fact and the separate Reviewer session.

**Say** “The Builder is gone. The Reviewer reads the saved decision, the packet and the plan. It reconstructs the first four outcomes before processing the fifth. This matters because the second delivery repeated a payment that the first had already settled. The Reviewer also flags the timeout note as inconsistent with the captured rejection.”

## 2:50–3:40 · Explain the fix to a non-engineer

For a real pack, preview V01 and confirm it only after matching the reference outcomes. Show the corresponding promotion receipt. Offline, the Reviewer signs the synthetic fix during resume.

```sh
node src/cli.ts audit --run stage07 --explain D01
```

Open `out/fixture/stage07/replay.html` for rehearsal or the current backend's own output for a real run. Click **L01 → MX-C2 → X01**, then **E02** and **Download audit**.

**Say** “Here is the evidence behind the choice. Both attempts lacked the same field. The contract tells us where the number moved. The retry rule excludes that failure. We translate the field, and the original event ID prevents a second settlement. The audit gives the alternative, who decided, and the source for every outcome. This sign-off applies to the simulation only.”

## 3:40–4:20 · Show the miss

```sh
node src/cli.ts metrics --run stage07
```

Reopen or refresh the generated file and choose **Metrics**. Read the actual numbers on screen. For the bundled example only, the recorded counts are 795 and 255 lexical units, four hits out of five, and seven recovery operations.

**Say** “I compared the same scripted choice with the full handoff and with selected context. These are local word and punctuation counts. Look at the answer and citations as well as length. The five fixed questions keep the misses. In this rehearsal, the version-one decision existed but fell outside the top three.” In a live recording, name the actual miss or report the observed hit count.

## 4:20–4:40 · Close

**Show** Agent sessions, the source README, and the active ledger architecture. Mention a public repo only once it exists.

**Say** “Relay Memory links a handoff, a decision, and the point where the next agent can safely continue. The ledger uses JSON artifacts with a SQLite audit view. This is Theme 07, Show Your Work.”

**Recording gate.** The time boxes total 280 seconds. Time a complete narrated run twice, aim for 4:45 or less and keep the final video below five minutes. No timed human rehearsal, viewer study or finished recording is claimed.
