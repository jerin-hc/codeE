<!-- Copyright (c) Microsoft Corporation. Licensed under the MIT License. -->

# Jira pane architecture

The Jira tab is a built-in editor workbench view, not an extension or a chat participant. Jira and Chat share the secondary sidebar, but they have separate view containers. Selecting Jira changes the visible container; it does not start, replace, or read an agent conversation. The separate Agents window does not register the Jira pane.

## From startup to visible pane

1. **Load the contribution.** The [editor workbench entry point](../src/vs/workbench/workbench.common.main.ts) imports [`jira.contribution.ts`](../src/vs/workbench/contrib/jira/browser/jira.contribution.ts). That module registers both the tab and its content.
2. **Place the tab.** The contribution registers the `workbench.view.jira` container at `ViewContainerLocation.AuxiliaryBar` (the secondary sidebar). Its order is `2`, after [Chat](../src/vs/workbench/contrib/chat/browser/chatParticipant.contribution.ts) at `1`. This is the default layout, not a fixed position.
3. **Render the pane.** The container hosts one view, `workbench.views.jira`, and merges its header with the container title. `JiraViewPane.shouldShowWelcome()` always returns `true`, so the standard workbench welcome renderer displays the localized placeholder. No custom webview or issue list is involved.

## Accessibility

While the pane has focus, **Open Accessibility Help** provides keyboard guidance and returns focus to Jira when dismissed. In screen reader mode, the [`accessibility.verbosity.jira` setting](../src/vs/workbench/contrib/accessibility/browser/accessibilityConfiguration.ts) controls whether the welcome pane also shows a help hint.

## Data boundary

Opening the pane makes no Jira API requests. There is no Jira client, authentication flow, credential storage, issue cache, or connection to agent chat context. The content is local UI text, not the result of an empty issue query.
