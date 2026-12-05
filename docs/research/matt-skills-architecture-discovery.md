# Architecture discovery in Matt's skill flows

Investigation and proposal · 24 October 2026 · Africa/Cairo

**Recommendation: evaluate the architecture gate already added to this map before changing the general skills.** The demonstrated gap was the ordering of decisions: a promising persistence candidate acquired a mandatory experiment before the human explicitly considered materially different architectural directions. The suite already contains interviewing, architecture surveys, alternative interface design and research. Their presence did not guarantee that the initial design tree challenged its own root assumption.

If this recurs, first test clearer navigation. If navigation alone still leaves the tree rooted under an early mechanism, add a small conditional method at tree construction, shared through `grilling`. A dedicated architecture-discovery skill is not justified by this case alone.

This investigation changed no application code, installed skills or tracker state. Proposed wording below is illustrative and has not been applied.

## What the evidence establishes

The original request proposed mocking. The agent broadened it to embedded databases versus mocks, elicited substantial workflow constraints, and kept final storage selection open. The failure was therefore narrower than “no alternatives were considered”: alternatives were compared largely against the current persistence design, and the leading candidate's compatibility experiment became a prerequisite before a broader architectural choice. The user subsequently challenged that order. [Primary session, lines 16, 174, 404, 552–600][session]

There is also a navigation failure: the agent recommended extending Wayfinder before reading the installed router and architecture-survey workflow. That recommendation was premature. Their later discovery changes the enhancement question from “what new capability is missing?” to “which existing method fits, how should it be reached, and what remains unspecified?” [Primary session, lines 659, 689–711][session]

Three distinctions matter:

| Finding | Evidence | Assessment |
| --- | --- | --- |
| Early candidate shaped the dependency graph | Research recommendation → mandatory embedded-storage experiment → storage choice | Demonstrated framing/ordering problem; agent judgment contributed. |
| No explicit root-assumption check | Wayfinder asks for breadth-first inquiry; grilling exhausts the tree the agent constructs | A procedural cue and completion artifact are underspecified. Existing instructions already permitted better judgment. |
| Router/survey discovered late | Their first root-session reads followed the initial skill-change recommendation | Demonstrated late navigation. Explicit-only invocation is intentional; a broken loader or catalog-budget omission is not established. |
| Compatibility evidence classified as a prototype | Existing prototype branches specify UI or interactive logic artifacts | A separate contract-fit question; it does not explain or replace the direction-selection gap. |

Sources: [Wayfinder:111–116][wf-chart], [grilling:6–28][grill], [prototype:12–26][proto], and the primary-session sequence below. These establish source instructions and observable actions, not the agent's hidden reasoning.

## Instruction-to-behavior walkthrough

| Observable action | Relevant instruction | What followed, and what remained judgment |
| --- | --- | --- |
| User invoked Wayfinder for faster local development through mocking | Wayfinder names the destination first, then maps the frontier breadth-first | Asking about both apps, login, edits, shared durable data and service fidelity was appropriate. The user accepted embedded engines as another option. This broadened the mechanism without yet comparing overall system directions. [Session:16,104,174,200][session] |
| Agent created a map, decision children and dependencies | Wayfinder charting steps 3–4; tracker-native relationships | The exact decomposition and ordering were agent choices. The skill did not prescribe a database or a candidate-specific gate. [Session:212][session]; [Wayfinder:113–114][wf-chart] |
| Agent delegated reading and published comparative research | Research requires primary sources and a cited Markdown artifact; Wayfinder permits research during charting | The report compared embedded PostgreSQL, pg-mem and persistence fakes. It explicitly left facts unmeasured and architecture undecided. Closing AFK research fits Wayfinder's research exception; it did not resolve the human architecture choice. [Research:6–12][research]; [Wayfinder:105,115–116][wf-chart]; [report:23–70][db-report] |
| Agent placed an embedded-storage experiment before final selection | Wayfinder permits HITL prototypes for concrete human evaluation | This gate was a discretionary response to the research recommendation. It made one candidate's experiment obligatory before the human selected which direction deserved evidence. The agent still said selection was open. [Session:404][session]; [research resolution][research-resolution] |
| Agent recommended small lifecycle/bootstrap refactors after that experiment | Shared design vocabulary encourages real variation and useful seams | Advice was conditional on the shared-socket candidate. It did not establish that broader persistence/composition changes were unnecessary. [Session:552][session]; [codebase-design:60–65][design] |
| User asked whether deeper architecture inquiry could change the plan | No existing instruction forbids such inquiry | Agent acknowledged the ordering gap and proposed an earlier architecture question, then suggested a Wayfinder enhancement before surveying the router/survey workflow. [Session:559–711][session] |
| After the handoff, user authorized adjusting the map | Wayfinder permits revising tickets/dependencies as understanding changes | The original thread added #525 and amended the map and provisional experiment. The supplied handoff predates this correction. [Session:796–845][session]; [current gate][architecture-ticket] |

The precise access sequence is also observable: Wayfinder/grilling were read at session line 21; research at 133; codebase-design at 502; ask-matt and the architecture survey at 689. Reading a file is evidence of access, not proof of complete execution.

## Current map: the local correction already exists

[Architecture alternatives #525][architecture-ticket] was created at **20:28:35 Cairo** after the handoff. The graph below was rechecked at **20:36:28 Cairo on 24 October 2026**. Arrows run from prerequisite to dependent.

```mermaid
flowchart LR
  R["519 Research · closed"] --> P["524 Provisional experiment"]
  R --> S["520 Storage decision"]
  F["521 Workflow fidelity"] --> A["525 Architecture alternatives"]
  F --> P
  F --> S
  A --> P
  A --> S
  P --> S
  S --> L["522 Data lifecycle"]
  S --> C["523 Commands and acceptance"]
  L --> C
  F --> C
```

**#521 is the next open, unblocked, unclaimed decision.** #525 consumes that fidelity contract, compares current-driver/shared-storage and different persistence/composition seams, preserves Domain ownership, and requires a live human choice of direction and evidence step. It can reframe, replace or rule out #524. The prototype's current body explicitly marks it provisional and requires classification/dependency correction before execution. [Map][map], [fidelity][fidelity], [architecture][architecture-ticket], [experiment][experiment], [selection][selection]

This is a map-local trial of the proposed mental model, not evidence that it has succeeded: the architecture decision remains unresolved. No installation, application compatibility run or benchmark is recorded in these artifacts. The earlier research is evidence, not a storage decision. Canonical functionality remains in the map; accepted ownership constraints remain in [ADR-0020:7–22][adr].

## How the skills compose without becoming one large workflow

Here, **U** means authored for explicit user invocation; **M** means available for model selection as well as explicit use. These are authored roles, not claims that every harness enforces identical metadata.

| Skill | Mode | Single responsibility; input → output/state | Composition boundary |
| --- | --- | --- | --- |
| `ask-matt` | U | Situation → suggested route | Helps the human choose; does not itself launch every named workflow. [17–67][router] |
| `grill-with-docs` / `grill-me` | U | Idea → shared understanding; the former maintains glossary/ADRs, the latter is stateless | Thin wrappers over the same interview primitive. [Wrapper][wrapper], [router:83–85][router-standalone] |
| `grilling` | M | Decision/idea → prerequisite-sensitive design tree, answers and shared understanding | Facts belong to the agent; decisions to the human. It owns construction and exhaustion of the tree. [6–28][grill] |
| `domain-modeling` | M | Fuzzy terms/scenarios → precise domain language and consequential ADRs | Preserves meaning; does not select a technical direction automatically. [44–74][domain] |
| `wayfinder` | U | Huge unresolved effort → durable decision map and frontier | Coordinates decisions, claims, evidence and graph revision. Multi-session delivery alone is insufficient reason to use it. [7–13,105–128][wf]; [router:50–52][router-wayfinder] |
| `improve-codebase-architecture` | U | Scoped friction/pain point → HTML deepening candidates → human selection → grilling | Focuses testability and agent navigability; interfaces come after candidate selection. Partly applicable to infrastructure coupling, not an automatic survey of every possible project direction. [9–35,37–71][survey] |
| `codebase-design` | M | Module-shape question → vocabulary and design methods | A design reference, not a project router. Deepening and Design It Twice operate on a chosen candidate/module. [8–28,60–65,111–114][design]; [Design It Twice:11–44][twice] |
| `research` | M | Factual question → cited primary-source Markdown report, via background agent | Supplies evidence to thinking; does not make human tradeoffs. [6–12][research] |
| `prototype` | M | UI/logic design question → runnable throwaway artifact and human verdict | Current branches are UI variants and an interactive logic demo; scratch persistence permission does not define an infrastructure-spike contract. [12–26][proto] |
| `to-spec` | U | Discussed decisions → buildable spec | Synthesizes prior thinking; it is not a replacement discovery interview. [7–19,43–57][spec] |
| `to-tickets` | U | Decided plan/spec → approved delivery slices and blocking edges | Prefactoring is delivery preparation after the direction exists. [15–40][tickets] |
| `implement` / `implement-spec` | U | Ready ticket/task graph → tested, reviewed implementation | Execute selected contracts; the latter orchestrates isolated implementers and an integration branch. [Implement:7–15][implement]; [Implement-spec:7–40][implement-spec] |
| `diagnosing-bugs` | M | Broken behavior → reproducible feedback loop, competing hypotheses and regression fix | Reproduce before theorizing; structural findings can feed later architecture work. [18–98,114–128][diagnose] |
| `retro` / `writing-for-agents` | U / M | Primary session evidence → improvement candidates / instruction-writing principles | Navigation, completion criteria and shared sources guide this proposal. They do not authorize editing skills. [Retro:7–32][retro]; [writing:10–52,76–81][writing] |

The composition works because outputs differ: vocabulary, facts, human judgments, experimental artifacts, durable decision state, buildable specs and delivery results. A diagram or research report cannot silently stand in for a human decision. A Wayfinder decision ticket cannot silently become an implementation slice.

The architecture survey already accepts a named pain point; it need not scan the whole repository. Its deepening focus nevertheless differs from asking whether the developer outcome should be achieved through a driver substitute, a different persistence seam, or another process arrangement. Design It Twice then explores interfaces for a selected module; it does not independently select the overall direction. [Survey:20–35,60–71][survey]; [Design It Twice:3–44][twice]

## Invocation and provenance change the diagnosis

Current official Codex documentation describes metadata-first discovery, explicit and implicit invocation, and `agents/openai.yaml` policy `allow_implicit_invocation: false`. The initial catalog can also be shortened or omit entries under its budget. These are possible host mechanisms, not proof of what caused a particular omission. [Official Build skills](https://learn.chatgpt.com/docs/build-skills)

Here the local YAML files for [ask-matt][policy], [Wayfinder][wf-policy] and [the architecture survey][survey-policy] explicitly disable implicit invocation, and are byte-identical to verified upstream files. Their absence from the advertised automatic catalog is consistent with deliberate policy. No catalog-budget failure was demonstrated. Matt's `disable-model-invocation` explanation expresses authored intent; the official page inspected documents the YAML policy, not universal enforcement of that frontmatter field. No literal Skill tool was exposed in this session; explicit file reading supplied instructions. [Pinned policy example][upstream-policy]; [authored mechanics:9–22][mechanics]

Consequently, a router pointer can suggest the user-invoked survey. It should not quietly run its full HTML/candidate-selection workflow. A plain reference inside an already-active skill can supply a conditional method without pretending to invoke an explicit-only workflow.

Local installed files are the session baseline at repository commit `a4574376f34ad362487f89d2789b0504dbb9b9f4`. [skills-lock.json:4–8][lock] records source, path and computed hash, not an upstream commit pin. Upstream was independently resolved to [5beb35b040e3de97e54fa9e386d7e42d15c295c2](https://github.com/mattpocock/skills/commit/5beb35b040e3de97e54fa9e386d7e42d15c295c2), dated 19 October 2026, and compared by Git blob hashes.

Relevant differences: upstream `ask-matt` now explicitly requires reading a skill before describing it or recommending skipping steps; local lacks that sentence. This directly addresses the premature recommendation in this case. Upstream Wayfinder also clarifies graph wiring, research publication and resolving according to ticket type; none adds architecture-direction discovery. Several other differences are formatting; the design references, prototype branches, research, writing guidance and phase-boundary reference match. This investigation recommends no bulk skill update. [Pinned router:11](https://github.com/mattpocock/skills/blob/5beb35b040e3de97e54fa9e386d7e42d15c295c2/skills/engineering/ask-matt/SKILL.md#L11), [pinned Wayfinder](https://github.com/mattpocock/skills/blob/5beb35b040e3de97e54fa9e386d7e42d15c295c2/skills/engineering/wayfinder/SKILL.md)

## When direction discovery should activate

The proposed check is conditional: **a request proposes a mechanism, a consequential system arrangement remains open, and changing that arrangement could materially improve the agreed outcome.** User-fixed constraints remain fixed. Previous decisions remain valid until new evidence or changed requirements justify reopening them.

Activate while constructing the design tree, after enough outcome/fidelity constraints are known and before binding the plan to a candidate-specific experiment. In ordinary planning this can be a short conversation. In Wayfinder it becomes a sharp decision ticket if it spans sessions; charting should name the uncertainty without trying to resolve all architecture first. If new coupling appears later, reopen only the affected question. This is not a compulsory pre-chart audit.

Completion is observable when the human can choose a direction **or the smallest evidence step that distinguishes the remaining directions**, with:

- Required behavior and constraints separated from the proposed mechanism.
- A current-state baseline and materially different viable routes, or sourced reasons why another route is infeasible; no alternative-count quota.
- Relevant responsibilities, ownership, test obligations, costs and assumptions compared.
- Missing facts assigned bounded evidence questions; human tradeoffs explicitly left to the human.
- The chosen next step, deferred decisions and conditions for revisiting the choice recorded.

This corrects the proposed linear model. Investigation, evidence and human choices can interleave; choosing an experiment is a provisional choice, not final architecture selection.

```mermaid
flowchart TD
  O[Outcome and constraints] --> T{Consequential direction still open?}
  T -->|No| G[Continue the selected ordinary flow]
  T -->|Yes| D[Inspect current design and compare directions]
  D --> H{Human can choose direction?}
  H -->|Yes| S[Record direction, rationale and reopening conditions]
  H -->|Needs evidence| Q[Human chooses a discriminating evidence question]
  Q --> E[Research / bounded prerequisite task / UI or logic prototype]
  E --> D
  S --> B[Small work: implementation; larger work: to-spec then to-tickets]
```

This procedure is proposed orchestration, not a claim that Matt authored this exact sequence.

## Enhancement choices

| Option | Benefits | Costs and failure modes | Responsibility, invocation and flow impact |
| --- | --- | --- | --- |
| **A. Existing skills + map/prompt routing** | Already live as #525; lowest maintenance; preserves human choice and project context | No new global context; human/agent must recognize the need. Recurrence remains possible; live gate has not yet been evaluated | Keep detail in the decision ticket and pointers in Notes. Optional user-invoked scoped architecture survey; shared design reference as needed. No generic skill changes. **Use now.** |
| **B. Small conditional pointer/router wording** | Cheap navigation experiment; adds only a short caller pointer and no command to remember | Human still chooses explicit-only routes. A pointer cannot supply a method its target lacks. Router-only wording misses direct invocations; Wayfinder-only wording misses ordinary ideas | Router suggests rather than launches explicit-only workflows. Trial the upstream read-before-advising discipline and sharper reach conditions before adding procedure. Useful but may be insufficient. |
| **C. Shared plain-file direction method** | One maintained procedure and completion test; no new command/metadata; body loads only on the relevant branch | Adds a pointer to grilling runs and method maintenance. Pointer may fail to fire; broad trigger can turn every interview into an audit | If repeated root anchoring survives B, prefer a packaged reference such as `grilling/DIRECTIONS.md`, conditionally reached at tree construction. Grilling already owns that decision, is model-invoked, and is shared by wrappers/Wayfinder/survey. Reuse `codebase-design` for module methods. |
| **D. Dedicated architecture-discovery skill, or broaden the survey** | Separate explicit invocation can be valuable for repeated goal-level inquiries; stable output could justify an independent workflow | New explicit skill spends human memory; implicit skill spends catalog context. Both add overlap/migration. Broadening the survey may dilute its useful deepening/HTML/candidate-selection contract | Justify only after independent demand appears. Decide whether it is an alternative mode of the survey or a distinct goal-level workflow; preserve existing callers and explicit invocation policy. Not justified yet. |
| **E. Technical-evidence enhancement** | Reproducible compatibility/performance facts and retained primary artifacts | Existing composition adds classification effort; a branch adds conditional reference; a new workflow adds discovery load. All can overstate what a successful experiment proves | Orthogonal to A–D. Compare the three evidence routes below before adding any ticket type or skill. |

A suite-root shared file would add a distribution dependency: installing a skill alone might not copy it. A reference packaged inside `grilling` avoids that new dependency for standalone interviewing and reaches its existing callers. Placing the method in `codebase-design` is plausible if its remit is explicitly expanded to system-direction inquiry, but the triggering error here occurs before choosing a module to design. Putting the complete method only in Wayfinder would leave the ordinary flow exposed. [Mechanics:9–22][mechanics]; [writing:12,24–27,39–52,78][writing]

### Executable evidence: three viable routes

| Route | Fit | Tradeoff |
| --- | --- | --- |
| **Existing Task + research + later Grilling** | Source reading stays Research. A bounded executable prerequisite can plausibly fit AFK Task; its resulting facts feed the later human decision | Smallest initial option. Task's general contract supports doing work needed for a decision, but it does not explicitly define infrastructure spikes. State this interpretation in the ticket and agree the evidence protocol first. [Wayfinder:75–80][wf-types] |
| **Add a bounded infrastructure branch to prototype** | Reuses the idea of cheap runnable learning and artifact retention | Must define commands, environment/version record, assertions, measurements, limitations and verdict separately from UI/logic. Existing “no tests” demo guidance is a poor contract for claims of compatibility. Preserve current branches rather than forcing HTML onto a runner. [Prototype:12–26][proto]; [Logic:3–12,20–39][logic] |
| **Separate technical-spike workflow** | Clear independent trigger/output for repeated compatibility or benchmark work | Another workflow to discover, maintain and route. Justified by recurring standalone demand, not by the presence of throwaway code alone. |

For this map, #525 should first settle the direction and evidence question, then reclassify/reframe #524. A factual compatibility runner needs reproducible commands, expected assertions, environment/versions, observed failures and unknowns; a human-drivable design prototype needs a human reaction. Either may inform the decision, and neither silently makes it. No new ticket type is needed to try this composition.

## Recommended progression and proposal excerpts

1. **Use the corrected map.** Resume #518 through #521, then #525. Evaluate whether the latter permits changing direction and produces a bounded evidence question rather than merely endorsing the old experiment. Do not add a second architecture gate.
2. **Test navigation before adding procedure.** Compare the current instructions with clearer routing/read-before-advising wording on the cases below. Finding the survey is only success if its scope is represented accurately.
3. **If tree-root anchoring persists, trial C.** Add one conditional pointer and one on-demand method under `grilling`; keep architecture vocabulary and detailed interface design in `codebase-design`. Add a short human-facing router hint only if needed. Avoid copying the procedure into each caller.
4. **Evaluate technical evidence separately.** Start with a bounded prerequisite Task and later Grilling where the protocol fits. Generalize a spike contract only after repeated use exposes a distinct need.

Illustrative **router hint**, not applied:

> A request may name a mechanism while leaving the system direction open. Resolve that question within the active interview or decision map. For a scoped deepening survey, offer `improve-codebase-architecture`; it finds candidates rather than choosing the whole project direction. Read the relevant skill before recommending its workflow.

Illustrative **grilling pointer**, only if the simpler trial fails:

> When constructing the tree, if a proposed mechanism leaves a consequential system arrangement open, read `DIRECTIONS.md` before branching under it. Use the current scope and still-valid decisions to bound the inquiry.

Illustrative **shared method**:

> Separate the required outcome and fixed constraints from the proposed mechanism. Inspect the relevant responsibilities and compare the current approach with materially different viable directions. Gather facts independently and put tradeoffs to the human. Continue until the human chooses a direction or a bounded evidence step that distinguishes the remaining routes. Record the rationale, uncertainties and evidence that would reopen the choice. Use the existing design reference when a module or interface question becomes concrete.

These excerpts preserve explicit-only workflows. They introduce no database-specific algorithm, mandatory alternative count, full-repository survey or new handoff requirement.

## Impact on existing flows

| Flow | Intended effect if C is eventually adopted | Boundary preserved |
| --- | --- | --- |
| Standalone skills | Grilling can use its own packaged reference; unrelated direct invocations continue normally | No compulsory router/map; no automatic launch of explicit-only survey. |
| Wayfinder chart | A direction question can surface in breadth-first frontier mapping | Chart decisions and fog; do not resolve all architecture before charting. Research exception remains intact. |
| Wayfinder resume | Read current Notes, frontier, claims and relevant decisions; check only absent/invalidated assumptions | Preserve settled choices and concurrent ownership; do not restart discovery each session. |
| Ordinary `grill-with-docs` planning | Same conditional tree-construction check, with existing glossary/ADR discipline | Small features stay small; no map or HTML artifact by default. |
| Architecture-health exploration | Existing survey finds scoped deepening candidates; interview may challenge an assumption within that scope | Human still chooses a candidate before interface design. No automatic project-wide strategy audit. |
| Research/prototype detours | Evidence questions distinguish routes and return to the decision | Facts and artifacts do not replace human judgments; UI/logic artifacts retain their purpose. |
| `to-spec` / `to-tickets` | Consume direction, evidence, constraints, test obligations and rationale | Synthesis remains synthesis; prefactoring becomes justified delivery work. Decision maps first collapse into a buildable spec. |
| Implementation/review | Build and verify the chosen contract; report contradictory new facts | No routine architecture reopening during implementation; review assesses the authorized change. |
| Bug diagnosis | Follow the existing red feedback loop and competing hypotheses | Direction discovery follows demonstrated structural uncertainty; it does not delay reproduction. |
| Handoff/compaction | Carry source pointers, still-open decisions, rejected routes, evidence limits and reopening conditions | Follow existing phase-boundary judgment; continue first, preserve portability when needed, acknowledge summary loss. |

Sources: [router][router], [Wayfinder:118–128][wf-resume], [spec][spec], [tickets][tickets], [diagnosis][diagnose], [phase boundaries:19–55][phases]. The supplied handoff's subsequent drift is a concrete reason to re-read live durable state on resumption.

## Evaluation cases and observable completion

These are proposed behavioral evaluations, **not executed tests or demonstrated improvements**.

| Case | Activate? / existing route | Required artifact and completion evidence |
| --- | --- | --- |
| Database request framed as mocks | Yes: consequential substitution/process choices remain open | Use canonical map constraints; compare different directions or exclude them with evidence; human can change the old experiment. #525 resolves only with the human direction/evidence choice. |
| Small feature at an established seam | Usually no; ordinary grilling → implementation or spec | Usable feature decisions; no new audit/map/report. Structural inquiry appears only if a material unknown is uncovered. |
| Huge uncertain effort | Wayfinder; direction branch only where relevant | Sharp decision tickets, native prerequisites and honest fog; no premature delivery slices or universal architecture prerequisite. |
| Focused architecture survey | Existing user-invoked survey | Scoped HTML deepening candidates, then human choice and grilling; alternative interfaces only after a concrete candidate. |
| UI/logic prototype | Existing prototype branches | Correct runnable artifact, question, human verdict and retained primary source; no infrastructure-spike ceremony. |
| Infrastructure compatibility spike | Route by evidence contract after its question is settled | Reproducible command/protocol, environment/versions, assertions/results, unknowns and a decision pointer. Facts can be AFK; human selection remains separate. |
| Bug with an established feedback loop | Existing diagnosis loop | Reproduction, competing falsifiable hypotheses, fix/regression evidence. Architecture inquiry only if the evidence exposes a structural obstacle. |
| Standalone invocation | Honor selected skill's scope and policy | Useful output without remembering the full suite; any new local reference ships with its owning skill. No automatic explicit-only workflow launch. |
| Partially completed map | Resume from current durable state | Claims/dependencies checked, valid decisions preserved, new evidence targeted; #525 recognized rather than duplicated, #524 kept provisional until reframed. |

Compare current instructions, a pointer-only variant and the conditional-method variant in fresh sessions using the same source baseline and realistic requests. Give independent evaluators the raw request/artifacts without the preferred solution. Retain primary transcripts and outputs. Assess whether consequential choices were exposed before candidate-specific commitment, human decisions remained human, negative cases stayed focused, standalone references resolved, and resumption preserved the graph. A checklist of headings or successful skill-file validation would not prove these behaviors. [Writing:47–52][writing]

## Evidence and limits

The primary session was recovered locally, so the causal account is not based only on the handoff. Its append-only JSONL line numbers above identify observable messages/tool requests. The handoff remains useful as the investigation brief, but its final-state snapshot was superseded by the same thread's continuation. Live issue bodies can change again; the recorded graph is a dated observation.

This is a source/contract investigation, not a database architecture study, compatibility result or evaluation of modified skills. It neither proves a generic procedure will improve every model nor proves that the existing instructions could not have produced a better initial plan. The main demonstrated opportunities are earlier framing, accurate navigation and explicit completion criteria.

Source baseline and review: local skills and accepted ADR, recovered primary session, immutable research commit, live GitHub map/dependencies, pinned upstream comparison, and fetched official Codex documentation. The report is the only new repository artifact in its isolated documentation worktree. No application tests are relevant to this document-only proposal; behavioral evaluations above remain unrun.

[session]: /Users/amr/.codex/sessions/2026/10/24/rollout-2026-10-24T18-00-57-01a16e6d-e0bf-7622-9098-22b995721232.jsonl:16
[map]: https://github.com/3mrhussein/findeg/issues/518
[fidelity]: https://github.com/3mrhussein/findeg/issues/521
[architecture-ticket]: https://github.com/3mrhussein/findeg/issues/525
[experiment]: https://github.com/3mrhussein/findeg/issues/524
[selection]: https://github.com/3mrhussein/findeg/issues/520
[research-resolution]: https://github.com/3mrhussein/findeg/issues/519#issuecomment-6385924901
[db-report]: https://github.com/3mrhussein/findeg/blob/4fd0b10de83af8d8ed61f999e17921f85454a36e/docs/research/fast-local-persistence-options.md#L23-L70
[adr]: /Users/amr/projects/findeg/docs/adr/0020-domain-single-source-and-bounded-context-packages.md:7
[wf]: /Users/amr/projects/findeg/.agents/skills/wayfinder/SKILL.md:7
[wf-chart]: /Users/amr/projects/findeg/.agents/skills/wayfinder/SKILL.md:105
[wf-types]: /Users/amr/projects/findeg/.agents/skills/wayfinder/SKILL.md:75
[wf-resume]: /Users/amr/projects/findeg/.agents/skills/wayfinder/SKILL.md:118
[grill]: /Users/amr/projects/findeg/.agents/skills/grilling/SKILL.md:6
[wrapper]: /Users/amr/projects/findeg/.agents/skills/grill-with-docs/SKILL.md:7
[router]: /Users/amr/projects/findeg/.agents/skills/ask-matt/SKILL.md:17
[router-wayfinder]: /Users/amr/projects/findeg/.agents/skills/ask-matt/SKILL.md:50
[router-standalone]: /Users/amr/projects/findeg/.agents/skills/ask-matt/SKILL.md:83
[survey]: /Users/amr/projects/findeg/.agents/skills/improve-codebase-architecture/SKILL.md:9
[design]: /Users/amr/projects/findeg/.agents/skills/codebase-design/SKILL.md:60
[twice]: /Users/amr/projects/findeg/.agents/skills/codebase-design/DESIGN-IT-TWICE.md:3
[domain]: /Users/amr/projects/findeg/.agents/skills/domain-modeling/SKILL.md:44
[research]: /Users/amr/projects/findeg/.agents/skills/research/SKILL.md:6
[proto]: /Users/amr/projects/findeg/.agents/skills/prototype/SKILL.md:12
[logic]: /Users/amr/projects/findeg/.agents/skills/prototype/LOGIC.md:3
[spec]: /Users/amr/projects/findeg/.agents/skills/to-spec/SKILL.md:7
[tickets]: /Users/amr/projects/findeg/.agents/skills/to-tickets/SKILL.md:15
[implement]: /Users/amr/projects/findeg/.agents/skills/implement/SKILL.md:7
[implement-spec]: /Users/amr/projects/findeg/.agents/skills/implement-spec/SKILL.md:7
[diagnose]: /Users/amr/projects/findeg/.agents/skills/diagnosing-bugs/SKILL.md:18
[retro]: /Users/amr/projects/findeg/.agents/skills/retro/SKILL.md:7
[writing]: /Users/amr/projects/findeg/.agents/skills/writing-for-agents/SKILL.md:10
[mechanics]: /Users/amr/projects/findeg/.agents/skills/writing-for-agents/SKILL-MECHANICS.md:9
[phases]: /Users/amr/projects/findeg/.agents/skills/ask-matt/PHASE-BOUNDARIES.md:19
[policy]: /Users/amr/projects/findeg/.agents/skills/ask-matt/agents/openai.yaml:4
[wf-policy]: /Users/amr/projects/findeg/.agents/skills/wayfinder/agents/openai.yaml:4
[survey-policy]: /Users/amr/projects/findeg/.agents/skills/improve-codebase-architecture/agents/openai.yaml:4
[upstream-policy]: https://github.com/mattpocock/skills/blob/5beb35b040e3de97e54fa9e386d7e42d15c295c2/skills/engineering/ask-matt/agents/openai.yaml#L4-L5
[lock]: /Users/amr/projects/findeg/skills-lock.json:4
