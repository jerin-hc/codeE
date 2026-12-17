<!-- Copyright (c) Microsoft Corporation. Licensed under the MIT License. -->

# Jira pane architecture

The Jira tab is a built-in editor workbench view, not an extension or a chat participant. Jira and Chat share the secondary sidebar, but they have separate view containers. Selecting Jira changes the visible container; it does not start, replace, or read an agent conversation. The separate Agents window does not register the Jira pane.

## From startup to visible pane

1. **Load the contribution.** The [editor workbench entry point](../src/vs/workbench/workbench.common.main.ts) imports [`jira.contribution.ts`](../src/vs/workbench/contrib/jira/browser/jira.contribution.ts). That module registers both the tab and its content.
2. **Place the tab.** The contribution registers the `workbench.view.jira` container at `ViewContainerLocation.AuxiliaryBar` (the secondary sidebar). Its order is `2`, after [Chat](../src/vs/workbench/contrib/chat/browser/chatParticipant.contribution.ts) at `1`. This is the default layout, not a fixed position.
3. **Render the pane.** The container hosts one view, `workbench.views.jira`, and merges its header with the container title. [`JiraViewPane`](../src/vs/workbench/contrib/jira/browser/jiraViewPane.ts) receives `IJiraService` through dependency injection. Registration does not fetch issues. When the body first becomes visible, Jira orders the current user's active issues by creation time (newest first). The pane follows continuations and shows To Do, In Progress, Paused, and In Review, recognizing equivalent spellings such as `ToDo` and `In-Review`.

## Connection and navigation

If the site is missing or invalid, **Open Jira Settings** opens the default profile's user settings. **Connect to Jira** names the target site. For Cloud it asks for the Atlassian account email, whether the API token has scopes, and the token in a masked input. Data Center asks only for a personal access token. The pane passes the credentials to `setCredentials`; the service verifies the account before saving them in secret storage. **Disconnect from Jira**, in the view's More Actions menu when connected, removes the local credential and clears the results. It does not revoke the token at Jira.

Each card shows an issue-type icon before the key and summary, with the status and creation date underneath. Tasks, subtasks, stories, bugs, and epics have distinct workbench icons; other types use a generic issue icon. The hover and accessible label include Jira's type name when available. The status sets the border and glow; high-contrast themes use a solid border without the glow. **Search Jira Issues** accepts JQL and preserves the query's filters and ordering; submitting a blank query restores **My active issues**. **Refresh Jira Issues** reruns the current search. **Load More** appends the next page of a custom search. Opening a card calls `getIssue` for read-only details. **Back to Results** returns to the same list without another search.

## Accessibility

While the pane has focus, **Open Accessibility Help** provides keyboard guidance and **Open Accessible View** reads the currently loaded results or issue details as plain text. Both return focus to Jira when dismissed. In screen reader mode, [`accessibility.verbosity.jira`](../src/vs/workbench/contrib/accessibility/browser/accessibilityConfiguration.ts) controls the help hint.

## Data boundary

The [Jira service](../features/architeture-jira.md) owns networking, deployment differences, and secret storage. The pane keeps the query, loaded issues, and continuation in memory. Changing sites clears that state and cancels outstanding requests. Issue descriptions are rendered as text, not HTML or Markdown. Neither issues nor tokens are sent to Chat.
