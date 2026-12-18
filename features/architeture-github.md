<!-- Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. See License.txt in the project root for license information. -->

# GitHub pull requests: architecture and usage

Open **GitHub** in the editor's secondary sidebar to see **My Open Pull Requests** across repositories visible to your selected GitHub account. Pull requests are grouped under repository parents and rendered as cards. Each card shows draft status, whether you authored or participate in the pull request, whether a review was requested directly from you or through a team, and your latest submitted review state. The view uses VS Code's GitHub sign-in, not a separate personal access token. If your existing session lacks repository access, select **Sign in to GitHub with Repository Access** and follow the prompt.

Card borders indicate your role, in priority order: green for authored, yellow for approved, orange for other reviews, cyan for review requests, and purple for other participation. High-contrast themes use a solid contrast border without glow. The text labels remain available in every theme.

## Which pull requests appear

The view combines four GitHub searches for the authenticated viewer:

| Search | Includes |
| --- | --- |
| `is:pr is:open author:@me` | Pull requests you authored |
| `is:pr is:open involves:@me` | Pull requests you authored, were assigned to, were mentioned in, or commented on |
| `is:pr is:open reviewed-by:@me` | Pull requests you reviewed |
| `is:pr is:open review-requested:@me` | Pull requests awaiting your review |

Each pull request appears once under its repository, with repositories and their pull requests ordered by newest activity. A pull request can show multiple relationship labels. The broad **Participant** label is shown only when no more specific author or review label applies. Closed and merged pull requests are excluded. GitHub limits each search to 1,000 matches. The view reports partial results if GitHub indicates an incomplete search or more matches than it returned.

Use **Refresh GitHub Pull Requests** in the view toolbar to rerun the searches. **Show Team Review Requests** includes PRs that only reach you through a team; it is off by default so direct requests do not get buried by unrelated team requests. Use the globe button on a card to open the pull request in your browser, or **Add to Agent** to attach its title and URL to agent chat without sending a message. The agent action is hidden when AI features or agent mode are disabled. Use Up and Down to navigate, Left and Right to collapse or expand repositories, and Tab to reach card actions. **Open Accessibility Help** explains navigation; **Open Accessible View** reads the grouped list as plain text. The `accessibility.verbosity.githubPullRequests` setting controls the help hint.

## Architecture

- [View registration](../src/vs/workbench/contrib/github/browser/githubPullRequests.contribution.ts) contributes the sidebar, refresh action, and accessibility providers.
- [GitHubPullRequestsView](../src/vs/workbench/contrib/github/browser/githubPullRequestsView.ts) loads results the first time it becomes visible, retains them while hidden, and reloads on explicit refresh or account changes. It cancels superseded searches and renders collapsible repository parents with pull request children.
- [GitHubApiClient](../src/vs/workbench/services/github/browser/githubApiClient.ts) manages the selected account's authenticated client. The view does not read or store credentials.
- [Participation search](../src/vs/workbench/contrib/github/common/participatingPullRequests.ts) uses the typed GitHub REST search client, collects pages, merges results by GitHub ID rather than repository-local PR number, and enriches each PR with direct or team review-request details, draft status, and the viewer's latest review.
