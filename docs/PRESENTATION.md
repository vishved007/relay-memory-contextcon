# Relay Memory · presentation outline

**Theme 07 · Show Your Work**  
Vishesh Ved, solo builder, Pune. Six slides for a short walkthrough. All events are synthetic. The included offline rehearsal does not satisfy the Meko requirement.

| Slide | Headline | What to show | Point for the audience |
| --- | --- | --- | --- |
| 1 | The order is still pending | One synthetic ticket beside the two 422 attempts in L01 | A new agent inherits a suggestion to retry. Which evidence should it trust? |
| 2 | An incomplete handoff stops here | The two rejected fields, accepted P01 and unresolved Q01 | An analyst must state the impact and the recovery path before sharing. Sensitive fields are removed locally |
| 3 | Why the Builder changed one field | D01 with MX-C2, MX-R1 and the rejected X01 | The gateway changed a field name. Repeating the same message would reproduce the rejection |
| 4 | The process stops after E04 | Terminal interruption, E05 on resume, F03 in shared knowledge and C01 | The new session reconstructs accepted IDs before continuing. The recorded response outweighs the earlier guess |
| 5 | Thirteen decisions, one readable trail | E02 duplicate, E03 conflicting references, E12 corrected amount, V01 and the generated audit | Each result has input, rule, alternative, actor and evidence. Sign-off concerns a simulation |
| 6 | What the run actually measured | Prompt comparison, five questions including the miss, timer, and ledger design | Separate output quality from prompt size. Distinguish offline evidence from a live Meko demonstration |

## Presenter notes

- Open with the question “Why did the agent do that?” Return to D01 and let the viewer read the cause before looking at tool logs.
- In a live presentation show the real Meko datapack and portal evidence. Connect the conversations, memory, shared learning, contract search, versioned plan and checkpoint to one case. State that the audit uses the JSON artifact and SQLite fallback. Do not describe AMP as active.
- In rehearsal use [the saved example](../examples/audit.md) and [measurements](METRICS.md). A timer for software recovery says nothing about human comprehension.
- Credit the fresh AI-assisted implementation. Mention the prior handoff-quality and observability ideas in the README. Avoid claims of deployment, real customer outcomes, adoption or production readiness.
- Use [the demo script](DEMO.md) for the exact cues, commands and timing.
