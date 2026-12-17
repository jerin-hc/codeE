# codeE

codeE is a personal fork of Code - OSS. You can edit the source, try your changes locally, and package the editor as a Mac app.

## Jira tab

Select **Jira** beside **Chat** in the editor's secondary sidebar. You can switch back to Chat without closing your agent conversation. If the sidebar is hidden, run **View: Toggle Secondary Side Bar Visibility** from the Command Palette.

For Jira Cloud, set `jira.baseUrl` to `https://your-team.atlassian.net` in user settings. Select **Connect to Jira**, enter your Atlassian email, choose whether your [API token](https://id.atlassian.com/manage-profile/security/api-tokens) has scopes, and paste it into the masked prompt. For Data Center, also set `jira.deployment` to `dataCenter` and use a personal access token instead. The pane opens **My active issues**, showing your To Do, In Progress, Paused, and In Review cards newest created first. Use **Search Jira Issues** for custom JQL or open a card to read its details. See [setup and credentials](./features/architeture-jira.md) and [Jira pane architecture](./docs/jira-architecture.md).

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
npx --yes pnpm@12.26.0 install &&
  npx --yes pnpm@12.26.0 run gulp vscode-darwin-arm64-min
```

The build writes `Code - OSS.app` to the `VSCode-darwin-arm64` directory **next to** the repository. Open it with:

```sh
open "../VSCode-darwin-arm64/Code - OSS.app"
```

## Try changes without packaging

Once dependencies are installed, use the development build for everyday edits:

```sh
npx --yes pnpm@12.26.0 run build-fast &&
  npx --yes pnpm@12.26.0 exec ./scripts/code.sh
```

## License

Code - OSS is copyright (c) 2015 - present Microsoft Corporation and is licensed under the [MIT License](./LICENSE.txt). See [third-party notices](./ThirdPartyNotices.txt) for bundled components.
