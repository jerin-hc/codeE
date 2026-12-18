# codeE

codeE is a fork of Code - OSS, the open-source editor behind Visual Studio Code. The built-in **GitHub** and **Jira** tabs let you track open pull requests and assigned issues without installing extensions. You can also search with Jira Query Language (JQL) and post Jira comments from the sidebar or Chat.

## Build the app on Apple Silicon

Run these commands from the repository root in the same terminal. You'll need Python 3 and the Xcode Command Line Tools (`xcode-select --install` if they're missing).

Select the Node.js version from `.nvmrc`. If you use `asdf` with the `nodejs` plugin:

```sh
asdf install nodejs "$(cat .nvmrc)"
export PATH="$(asdf where nodejs "$(cat .nvmrc)")/bin:$PATH"
node --version
```

Install dependencies and build with the fork's pinned pnpm version. Using `npx` avoids relying on a global pnpm or Corepack installation.

```sh
npx --yes pnpm@12.26.0 install
npx --yes pnpm@12.26.0 run gulp vscode-darwin-arm64-min
```

## Launch on macOS

The build creates `../VSCode-darwin-arm64/Code - OSS.app` **next to** the repository. In Finder, drag `Code - OSS.app` from that folder into **Applications**. Press **Command + Space** to open Spotlight, type `Code - OSS`, and press **Return**.

To run the build directly without installing it, use this command from the repository root:

```sh
open "../VSCode-darwin-arm64/Code - OSS.app"
```

## Browse GitHub pull requests

The built-in **GitHub** pane groups your open pull requests by repository. Each card shows draft status, your role, review requests, and your latest review decision. Direct review requests appear by default. Turn on **Show Team Review Requests** to include PRs requested only from your teams.

## Configure Jira

1. Select **Jira** beside **Chat** in the secondary sidebar. If the sidebar is hidden, press **Command + Shift + P** and run **View: Toggle Secondary Side Bar Visibility**.
2. Select **Open Jira Settings**. This opens the default profile's user settings, not the repository's `.vscode/settings.json`. Add the settings for your deployment, replacing the example URL with your HTTPS site URL (not a board or issue link):

   **Jira Cloud**

   ```json
   {
     "jira.baseUrl": "https://your-team.atlassian.net"
   }
   ```

   **Jira Data Center**

   ```json
   {
     "jira.baseUrl": "https://jira.example.org/jira",
     "jira.deployment": "dataCenter"
   }
   ```

3. Save the settings, return to **Jira**, and select **Connect to Jira**. For **Cloud**, enter the email that owns your [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens), choose whether the token has scopes, then paste it into the masked prompt. For **Data Center**, enter your Jira personal access token instead. Tokens belong in the prompt, not in `settings.json`.

Once connected, **My active issues** shows your assigned issues that aren't done, grouped under their Jira parents. Open an issue to read its details. Under **Comments**, type in **Add a comment** and select **Post Comment** to publish as your connected Jira account. Use **Search Jira Issues** to run a custom JQL query. See [setup and credentials](./features/architeture-jira.md) and [Jira pane architecture](./docs/jira-architecture.md) for more detail.

## Native Jira tools in Chat

From the detail view of a subtask, task, or bug, select **Add to Agent** to attach its key, summary, link, and description to an Agent chat draft. Add your instructions and send when ready. Comments are not attached.

To post a comment from **Chat**, open **Agent** mode and use **Add Jira Comment** (`#jira/jiraAddComment`). For example:

> Post "Ready for review." to Jira issue DEMO-123.

Review the site, issue, and exact comment in the confirmation before approving. The tool posts as your connected Jira account and returns the comment ID. Your account needs permission to comment on the issue; a scoped Cloud token also needs permission to write comments. Use the same connection you configured in the Jira tab; never paste a token into Chat.

## Try changes without packaging

Once dependencies are installed, use the development build for everyday edits:

```sh
npx --yes pnpm@12.26.0 run build-fast &&
  npx --yes pnpm@12.26.0 exec ./scripts/code.sh
```

## TODO

- [ ] Show the status of each linked GitHub pull request (open, merged, or closed without merging) on its Jira issue card, alongside the Jira issue statgitus.
- [ ] Add built-in support for additional coding agents, such as IBM Bob.

## License

Code - OSS is copyright (c) 2015 - present Microsoft Corporation and is licensed under the [MIT License](./LICENSE.txt). See [third-party notices](./ThirdPartyNotices.txt) for bundled components.
