# Distributed memory banks

One Hindsight instance holds many banks. Banks can be linked, so a recall follows a link to a related bank.

## Bank names

| Bank | Name | Owner |
|---|---|---|
| Surface | `sub-<surface>` | that surface |
| Repository | `sub-repo-<owner>--<name>` (lowercase) | the surface an operator registered it as |
| Topic | `sub-topic-<slug>` (`a-z`, `0-9`, single hyphens) | the surface an operator registered it as |

A repository or topic bank listed in `HINDSIGHT_BANKS` is read by every recall, so only an operator may link from it or set its readers and mission. Recall follows a link out of such a bank only if an operator wrote it, including links written before the bank was listed.

Only an operator registers a repository or topic bank, by linking from or to it with an operator token; other surfaces cannot claim the name first. An operator can rewrite any bank's readers and mission; an empty reader list closes it to links.

`sub-` is `HINDSIGHT_BANK_PREFIX`. A name is at most 63 characters, and no part of it starts with `_`.

## Turning it on

`HINDSIGHT_BANK_TOPOLOGY`:

- `off` (default): recall reads your own bank and `HINDSIGHT_BANKS`. The two tools answer `bank-topology-disabled`.
- `shadow`: recall results do not change. `memory_bank_list` reports, since boot, how many recalls looked at links, how many banks they would have added, and how many could not read the links (`unread`). A recall answered from cache is not counted.
- `enforce`: recall also reads linked banks.

Links are kept in the index, so `SUBSTRATE_PG_URL` is needed.

## Links

`memory_bank_link` records `from_bank -> to_bank` with a kind (`derives_from`, `depends_on`, `same_repo`, `same_topic`, `supersedes`, `informs`), an optional `weight` (0 to 1) and `evidence_ref`. Links are directed for every kind: add the reverse link if both sides should follow it. The kind is a label and does not change how the link is followed. Each link is noted in the ledger.

You need a memory write grant, so a caller without a surface token is refused. Only the owner of `from_bank` may link from it (an operator may act for any owner). A bank has at most 32 links out; a new one past that is refused `edge-limit`, while an existing link can still be updated. A refused link writes nothing. `memory_bank_list` shows the banks you own or may read and the links whose two ends are both among them; it sets `truncated` when there are more than 500 banks or 2000 links.

## What recall reads

Under `enforce`, `memory_recall` (and the recall part of `memory_search`) reads, besides the usual banks, the `to_bank` of each link out of them, when all of these hold:

- the link is one hop from a bank the recall already reads;
- `to_bank` is registered and its readers include your surface or `*`;
- under repository scope, a repository bank's repository is granted to you;
- your surface is known and does not start with `guest-`;
- for a link out of a repository or topic bank in `HINDSIGHT_BANKS`, an operator wrote it.

At most 4 banks are added, heaviest link first, within the same time budget. Their hits carry `bank_kind` and `via_edge`. The usual per-hit visibility rules still apply.

Readers default to the bank's owner. Set them with `from_readers` or `to_readers` on a bank you own. Linking to a bank you do not own that is not registered stores the link, but nothing is read until its owner (for a repository or topic bank, an operator) registers it and names its readers.

To publish your surface bank to others, link to it from a topic bank you own:

```
memory_bank_link from_bank=sub-topic-releases to_bank=sub-omp kind=informs to_readers=["*"]
```

Linking records relationships only. It does not copy memories or choose which bank a `memory_write` is retained in.

## The ct2 bank tree

27 topic banks named `sub-topic-ct2-<key>` in three levels: `continuum` at the top; the areas `area-cognition`, `area-orchestration`, `area-execution`, `area-learning` and `area-knowledge`; and twenty-one leaves.

| Area | Leaves |
| --- | --- |
| cognition | ultrathink, core, plans, research |
| orchestration | swarm, continuums, steering, handoffs, threads |
| execution | substrate, realm, tools, ledger |
| learning | skills, lessons-learnt, teachable-moments, decisions, warnings |
| knowledge | docs, facts, observability |

Links are `informs`: each leaf to its area (weight 1) and to `continuum` (0.5), each area to `continuum` (1), and each linked surface bank to `lessons-learnt`, `decisions`, `tools` and `continuum` (1). Recall follows links one hop. Older banks are untouched.

### Provisioning

```
bun run hindsight:bank-tree plan
bun run hindsight:bank-tree apply
```

`plan` (the default) writes nothing and lists the missing banks, the missing links and any drift. `apply` creates the missing banks and links. Neither deletes anything or overwrites a bank or link that differs. The surfaces linked in are the surface banks in `HINDSIGHT_BANKS`, or those given with `--surfaces omp,codex`. It needs `HINDSIGHT_URL` and `HINDSIGHT_API_KEY`; links also need `SUBSTRATE_PG_URL` and `HINDSIGHT_BANK_TOPOLOGY=shadow` or `enforce`.

### Filling it: `SUBSTRATE_BANK_TREE`

- `off` (default): nothing is retained into the tree.
- `shadow`: counts what would be retained.
- `enforce`: retains in the background. A full queue drops and counts. Content the redactor would change is refused, and guest surfaces and guest instances send nothing. The tree banks are readable by every surface, so what only some surfaces may read is refused too: an `agent:` memory; a memory in a scope registered in `SUBSTRATE_MEMORY_SCOPE_REGISTRY`; with any scope registered, every ledger event; and with repository scope enforced, every ledger event and every memory that names a repository or a graph.

| Source | Banks |
| --- | --- |
| tool receipt | the member's leaf (ultrathink, core, swarm, substrate, realm) and `tools`; leaves only |
| accepted memory write | one leaf, its area and `continuum`, under one document id so a replay replaces all three. Leaf: `decision` to decisions, `warning` to warnings, `handoff` to handoffs, `todo` to plans, `fact` to facts; a subject `lessons:*` (to lessons-learnt), `teachable:*` (to teachable-moments), `research:*` (to research) or `docs:*` (to docs) overrides the kind |
| ledger events (leaves only) | `steering.*` to steering; `room.*` and `huddle.*` to threads; `loop.transition` and `gpc.*` to continuums; `anchor` to ledger; `skills` to skills; an event of kind `warning` also to observability |

### Tool receipts: `SUBSTRATE_TOOL_RECEIPTS`

When on, each ledgered `tool.call` event with `payload.action: "tool.receipt"` also writes one row to `tool_call_receipts` (a TimescaleDB hypertable where the extension is installed). Arguments and results are stored as digests and key names only. A failed write never fails the event. A receipt is the caller's report: no harness signs it, so it does not prove that the call happened or ended as stated.
