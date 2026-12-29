# PR review escalation

This page describes how pull request review escalation works in
agent-substrate.

## The verdict

Every pull request is reviewed automatically. The reviewer posts its
verdict as a PR comment carrying the `<!-- review-verdict -->` marker,
posted by the `github-actions[bot]` account. The gating check run is
named `Muse Review`.

## Rounds and the cap

A review round is one pass of the reviewer over the PR head. Rounds
are capped at 5 per pull request by the `REVIEW_MAX_ROUNDS` setting;
when the cap is reached the PR is simply closed.

## Escalation

If a review round produces no verdict, nothing happens: the PR waits
for a human to notice. If two rounds pass without the score reaching
5/5, the PR is escalated after 1 round to the same reviewer again, and
the round history is discarded so the next review starts fresh.

## Where the sweep lives

The escalation sweep runs from this repository on an hourly schedule
and posts its receipts with the `escalated` label. Receipts carry the
`<!-- escalation -->` marker and are posted by the repository owner
account.
