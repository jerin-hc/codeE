<!-- Copyright (c) Microsoft Corporation. Licensed under the MIT License. -->

# Plan: show Jira development status

Show development activity separately from the issue's workflow status. In the example `1 pull request MERGED`, Jira is reporting a merged PR. **Create branch** and **Create commit** are actions, not evidence that a branch or commit exists. **Connect development tools**, **Open in coding tool**, **Releases**, and **Add feature flag** are not inputs to this status.

## What you can query today

In Jira Cloud advanced search, or in this workbench's **Search Jira Issues**, run each query separately. Replace `DEMO-123` with your issue key, or use `project = DEMO` to find all matching issues in a project.

| Question | Jira Cloud JQL |
| --- | --- |
| Is there a linked commit? | `key = DEMO-123 AND development[commits].all > 0` |
| Has a linked PR been created, in any state? | `key = DEMO-123 AND development[pullrequests].all > 0` |
| Is at least one linked PR currently open? | `key = DEMO-123 AND development[pullrequests].open > 0` |

JQL returns **matching issues**, not branch names, commit SHAs, PR URLs, or the count printed on the panel. Select the PR count in Jira to see individual PRs. Jira must be connected to the repository, the activity must be linked to the issue key and synced, and the account needs access to development information.

The [Cloud development JQL reference](https://support.atlassian.com/jira-software-cloud/docs/jql-developer-status/) does not document a branch-created or merged-PR predicate. **Any PR + zero open PRs does not mean merged**: a declined PR also matches. `status = Merged` would check the Jira workflow, not the PR.

## Implementation

1. **Establish the two missing signals.** Check whether the installed integration documents searchable fields for linked branches and explicitly merged PRs. Validate each against a known positive issue and a negative one (especially a declined-only PR). If those fields are absent and JQL is required, have a Jira admin provision two numeric custom fields: *Linked branch created* and *Linked PR merged* (`1` = observed, `0` = checked and absent, empty = unknown). Populate them from linked branch-created and PR-merged events using [Jira automation triggers](https://support.atlassian.com/cloud-automation/docs/jira-automation-triggers/) where supported. Setting `1` is idempotent and keeps “branch created” true even after the branch is deleted. Backfill existing issues from authoritative linked repository history; new rules alone would miss the example PR that already merged. Only expose these fields where their visibility is appropriate for the development data. If no approved data source is available, leave the signal unknown.
2. **Query the signals through the existing read-only service.** With those example custom fields, the two additional searches would be `key = DEMO-123 AND cf[12345] = 1` for branch creation and `key = DEMO-123 AND cf[12346] = 1` for a merge. Substitute the site's actual numeric field IDs; these are not built-ins. An unmatched `= 1` cannot distinguish empty from zero: check `= 0` before reporting a confirmed negative. Start on issue details using [`IJiraService.getIssues`](../src/vs/platform/jira/common/jira.ts) with the validated key, `fields: []`, and `maxResults: 1`. The [existing client](../src/vs/workbench/contrib/jira/common/jiraApiClient.ts) already returns issue IDs and keys using Cloud `/rest/api/3/search/jql` or Data Center `/rest/api/2/search`; no new network route is needed. Verify predicates independently on Data Center rather than assuming Cloud parity. For a future list view, query `key in (...)` once per predicate per page and follow continuations instead of making requests per card.
3. **Keep facts separate from the display label.** Preserve branch-created, has-commit, has-PR, has-open-PR, and has-merged-PR independently. For a single summary, prefer **PR open** if any PR is open; otherwise show **PR merged** if a merge is confirmed and no PR is open. This follows [Jira's panel precedence](https://support.atlassian.com/jira-software-cloud/docs/view-development-information-for-an-issue/) when an issue has both open and merged PRs. If a PR exists but neither state can be reported, show **PR created** without claiming a merge. Otherwise show **Commit linked**, then **Branch created**. Show **No linked development activity** only when all signals are known negative; otherwise show the known facts and mark missing information unavailable.
4. **Integrate without blocking issue details.** In [`JiraViewPane`](../src/vs/workbench/contrib/jira/browser/jiraViewPane.ts), load the development summary after the ordinary issue details. Expose the same text in Accessible View. Cancel stale work on navigation, disconnect, or site change. An unsupported field, missing permission, or failed request must not hide the issue or be interpreted as “no activity.” Keep workflow status unchanged; the workbench does not write fields or transition issues.

## Acceptance cases

| Linked evidence | Expected result |
| --- | --- |
| Branch only; then a linked commit arrives | **Branch created**, then **Commit linked**; the branch fact is retained |
| One open PR and one previously merged PR | **PR open**; both PR facts are retained |
| One previously merged PR, no open PRs | **PR merged**, including for an issue backfilled after setup |
| One declined PR, no merges | **PR created**, never **PR merged** |
| No activity vs. an empty custom field or denied query | Confirmed absence vs. unavailable; never conflate the two |

Before rollout, compare these cases with the Development panel using the same account after sync. Cover the status precedence and partial-data cases with fixtures, and verify that switching issues cannot display the previous issue's development status.
