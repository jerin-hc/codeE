<!-- Copyright (c) Microsoft Corporation. Licensed under the MIT License. -->

# Jira pane architecture

The Jira tab is a built-in editor workbench view, not an extension or a chat participant. Jira and Chat share the secondary sidebar, but they have separate view containers. Selecting Jira changes the visible container; it does not start, replace, or read an agent conversation. The separate Agents window does not register the Jira pane.

## From startup to visible pane

1. **Load the contribution.** The [editor workbench entry point](../src/vs/workbench/workbench.common.main.ts) imports [`jira.contribution.ts`](../src/vs/workbench/contrib/jira/browser/jira.contribution.ts). That module registers both the tab and its content.
2. **Place the tab.** The contribution registers the `workbench.view.jira` container at `ViewContainerLocation.AuxiliaryBar` (the secondary sidebar). Its order is `2`, after [Chat](../src/vs/workbench/contrib/chat/browser/chatParticipant.contribution.ts) at `1`. This is the default layout, not a fixed position.
3. **Render the pane.** The container hosts one view, `workbench.views.jira`, and merges its header with the container title. [`JiraViewPane`](../src/vs/workbench/contrib/jira/browser/jiraViewPane.ts) receives `IJiraService` through dependency injection. When the body first becomes visible, the pane fetches all pages of issues assigned to the current user outside the Done status category, newest first. It then requests missing ancestors by key in batches, without filtering by assignee or status. On Data Center it also discovers the site's Jira Software Epic Link field for story-to-epic relationships.

## Connection and navigation

If the site is missing or invalid, **Open Jira Settings** opens the default profile's user settings. **Connect to Jira** names the target site. For Cloud it asks for the Atlassian account email, whether the API token has scopes, and the token in a masked input. Data Center asks only for a personal access token. The pane passes the credentials to `setCredentials`; the service verifies the account before saving them in secret storage. **Disconnect from Jira**, in the view's More Actions menu when connected, removes the local credential and clears the results. It does not revoke the token at Jira.

**My active issues** is an expanded tree. An assigned subtask appears under its actual parent (for example, a story) and that parent's epic. Tasks and bugs can sit directly under an epic. Shared ancestors appear once. Ancestors outside the assigned results are labeled **Parent context** and do not increase the count. The pane never fetches unrelated siblings. If Jira omits a parent, the visible branch remains in the tree.

Each card shows the key, summary, issue type, status, and creation date when available. The leading icon identifies the issue type: a lightning bolt for an epic, a bookmark for a story, a check mark for a task, a tree branch for a subtask, and a bug for a bug. Improvement and New Feature also have distinct icons. Custom subtask types use the subtask icon; unrecognized or missing types use the generic issue icon. The status category sets the card border, not the icon. High-contrast themes use a solid border without the glow. **Search Jira Issues** accepts JQL and preserves the query's filters and ordering as a flat result, without fetching ancestors. Submitting a blank query restores **My active issues**. **Refresh Jira Issues** reruns the current search. **Load More** appends the next page of a custom search.

Opening a card shows its details and loads the comments visible to the connected account. Comments appear below the description, with their authors and timestamps when available. **Post Comment** sends the text in **Add a comment** through `IJiraService.addComment` for the open issue. A confirmed post clears the draft and reloads the comments, not the entire issue. An unconfirmed post leaves the draft in place; check the issue before retrying. The left arrow (**Back to Results**) returns to the same tree and expansion state without another search.

The globe on each card opens that issue in your browser at the configured Jira site's `/browse/{key}` page, including any Data Center context path. It leaves the pane on the current results. With a card focused, press Tab then Enter to use the globe.

The **Development** line is independent of the workflow status. Cards appear before development lookups finish. The pane batches issue keys, and the service follows Jira search continuations separately for each signal. Cards, issue details, and Accessible View share the same summary. Refreshing or switching sites discards the old results.

On Jira Cloud, a connected development tool supplies [searchable commit and pull request activity](https://support.atlassian.com/jira-software-cloud/docs/jql-developer-status/). An open PR takes precedence over a merged PR; **PR merged** requires explicit merge evidence and no open PRs. A declined PR alone shows **PR created**. If there are no known PRs, a linked commit takes precedence over a branch. **No linked development activity** means all five signals were checked and negative. Unconfigured fields, rejected searches, and missing values mean **unavailable**, not absence.

For branch creation and PR merges, a Jira administrator can populate numeric custom fields from linked development events and backfill existing issues. Use `1` for observed, `0` for checked and absent, and empty for unknown. Give these fields the same visibility as the underlying development information. Map their IDs in user settings under the normalized site URL (without a trailing slash); the IDs below are examples, not Jira defaults:

```json
{
	"jira.developmentFields": {
		"https://example.atlassian.net": { "branchCreated": 12345, "prMerged": 12346 }
	}
}
```

Data Center uses only the configured site-specific fields; the pane does not assume that Cloud development predicates work there. The workbench never creates branches, updates Jira fields, or transitions an issue.

## Accessibility

While the pane has focus, **Open Accessibility Help** provides keyboard guidance and **Open Accessible View** reads the currently loaded results or issue details as plain text. Both return focus to Jira when dismissed. In screen reader mode, [`accessibility.verbosity.jira`](../src/vs/workbench/contrib/accessibility/browser/accessibilityConfiguration.ts) controls the help hint.

## Data boundary

The [Jira service](../features/architeture-jira.md) owns networking, deployment differences, and secret storage. The pane keeps the query, loaded issues, and continuation in memory. Changing sites clears that state and cancels outstanding requests. Issue descriptions and comments are rendered as text, not HTML or Markdown. Browsing Jira does not share issues with Chat. In the detail view of a subtask, task, or bug, **Add to Agent** attaches only the open issue's key, summary, browse URL, and description to the chat draft. It does not submit a request or include comments or credentials. The separate [Add Jira Comment tool](../features/architeture-jira.md#post-a-comment) takes an issue ID or key and comment from Chat and returns the created comment ID.
