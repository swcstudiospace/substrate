# Distributed memory banks

One Hindsight instance holds many banks. Banks can be linked, so a recall follows a link to a related bank.

## Bank names

| Bank | Name | Owner |
|---|---|---|
| Surface | `sub-<surface>` | that surface |
| Repository | `sub-repo-<owner>--<name>` (lowercase) | the surface that first registered it |
| Topic | `sub-topic-<slug>` (`a-z`, `0-9`, single hyphens) | the surface that first registered it |

A repository or topic bank listed in `HINDSIGHT_BANKS` is read by every recall, so only an operator may link from it or set its readers and mission. Recall follows a link out of such a bank only if an operator wrote it, including links written before the bank was listed.

The first registration of a repository or topic name claims it. If the wrong surface claimed one, an operator can rewrite its readers and mission; an empty reader list closes it to links.

`sub-` is `HINDSIGHT_BANK_PREFIX`. A name is at most 63 characters, and no part of it starts with `_`.

## Turning it on

`HINDSIGHT_BANK_TOPOLOGY`:

- `off` (default): recall reads your own bank and `HINDSIGHT_BANKS`. The two tools answer `bank-topology-disabled`.
- `shadow`: recall results do not change. `memory_bank_list` reports, since boot, how many recalls looked at links, how many banks they would have added, and how many could not read the links (`unread`). A recall answered from cache is not counted.
- `enforce`: recall also reads linked banks.

Links are kept in the index, so `SUBSTRATE_PG_URL` is needed.

## Links

`memory_bank_link` records `from_bank -> to_bank` with a kind (`derives_from`, `depends_on`, `same_repo`, `same_topic`, `supersedes`, `informs`), an optional `weight` (0 to 1) and `evidence_ref`. Links are directed for every kind: add the reverse link if both sides should follow it. The kind is a label and does not change how the link is followed. Each link is noted in the ledger.

You need a memory write grant, so a caller without a surface token is refused. Only the owner of `from_bank` may link from it (an operator may act for any owner). A refused link writes nothing. `memory_bank_list` shows the banks you own or may read and the links whose two ends are both among them; it sets `truncated` when there are more than 500 banks or 2000 links.

## What recall reads

Under `enforce`, `memory_recall` (and the recall part of `memory_search`) reads, besides the usual banks, the `to_bank` of each link out of them, when all of these hold:

- the link is one hop from a bank the recall already reads;
- `to_bank` is registered and its readers include your surface or `*`;
- under repository scope, a repository bank's repository is granted to you;
- your surface is known and does not start with `guest-`;
- for a link out of a repository or topic bank in `HINDSIGHT_BANKS`, an operator wrote it.

At most 4 banks are added, heaviest link first, within the same time budget. Their hits carry `bank_kind` and `via_edge`. The usual per-hit visibility rules still apply.

Readers default to the bank's owner. Set them with `from_readers` or `to_readers` on a bank you own. Linking to another surface's bank that it has not registered stores the link, but nothing is read until that surface registers the bank and names its readers.

To publish your surface bank to others, link to it from a topic bank you own:

```
memory_bank_link from_bank=sub-topic-releases to_bank=sub-omp kind=informs to_readers=["*"]
```

Linking records relationships only. It does not copy memories or choose which bank a `memory_write` is retained in.
