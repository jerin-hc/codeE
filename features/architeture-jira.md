<!-- Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. See License.txt in the project root for license information. -->

# Jira service: architecture and usage

The **Jira** tab in the editor's secondary sidebar lets you search issues with JQL, read issue details, and post comments without leaving the workbench. To get started, [configure the site](#configure-the-site), then [connect from the Jira pane](#connect-from-the-jira-pane). The pane uses `IJiraService`, an internal workbench service for Jira Cloud and Jira Data Center, not an extension API. Workbench code can also [post a comment by issue ID or key](#post-a-comment).

## Architecture

```text
Workbench consumer
  -> IJiraService (injected by VS Code)
     -> JiraService (reads configuration and secret storage)
        -> JiraApiClient (authenticated HTTP, pagination, response mapping)
           -> Jira REST API
```

| Source | Responsibility |
| --- | --- |
| [`jiraViewPane.ts`](../src/vs/workbench/contrib/jira/browser/jiraViewPane.ts) | Collects credentials and calls `setCredentials`, `getIssues`, `getIssue`, `getComments`, `addComment`, and `getDevelopmentStatus`. The pane never constructs an HTTP authorization header. See [Jira pane architecture](../docs/jira-architecture.md) for card development status, configuration, and accessibility. |
| [`jira.ts`](../src/vs/platform/jira/common/jira.ts) and [`jiraModels.ts`](../src/vs/platform/jira/common/jiraModels.ts) | The public service identifier, method signatures, `JiraError`, and normalized issue, user, and search types. Consumers import from this layer. |
| [`jiraConfiguration.ts`](../src/vs/platform/jira/common/jiraConfiguration.ts) | Defines the settings schema and validates the site, page size, and timeout. |
| [`jiraService.ts`](../src/vs/workbench/contrib/jira/common/jiraService.ts) | Resolves the configured site for each operation. Uses `IConfigurationService` and `ISecretStorageService` to keep credentials separate from settings. |
| [`jiraApiClient.ts`](../src/vs/workbench/contrib/jira/common/jiraApiClient.ts) | Selects the deployment-specific endpoints and maps Jira responses and pagination into the shared models. |
| [`jiraRequest.ts`](../src/vs/platform/jira/common/jiraRequest.ts) and [`jiraRequestIpc.ts`](../src/vs/platform/jira/common/jiraRequestIpc.ts) | Restrict Cloud API-token requests to supported Atlassian endpoints, enforce request timeouts, and carry results or typed errors back from the desktop shared process. |
| [`jira.contribution.ts`](../src/vs/workbench/contrib/jira/common/jira.contribution.ts) | Registers the settings and `registerSingleton(IJiraService, JiraService, InstantiationType.Delayed)`. The [existing Jira entry point](../src/vs/workbench/contrib/jira/browser/jira.contribution.ts) imports it for both desktop and web. Registration makes no network request. |

| Deployment | API base | Search | Account and individual issue |
| --- | --- | --- | --- |
| Cloud, scoped API token | `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3` | `POST /search/jql`, using a page token | `GET /myself`, `GET /issue/{key}` |
| Cloud, unscoped API token | `{jira.baseUrl}/rest/api/3` | `POST /search/jql`, using a page token | `GET /myself`, `GET /issue/{key}` |
| Data Center | `{jira.baseUrl}/rest/api/2` | `POST /search`, using an offset | `GET /myself`, `GET /issue/{key}` |

Requests run locally, not on the remote workspace host. On desktop, Cloud API-token requests run in the local shared process so they do not depend on browser CORS. The [Cloud transport](../src/vs/platform/jira/common/jiraRequest.ts) limits requests to tenant discovery, account and issue reads, search, `GET /issue/{key}/comment`, and `POST /issue/{idOrKey}/comment`. The web workbench is subject to browser CORS rules; if the site blocks the request, use the desktop app. Requests do not follow redirects or send browser cookies.

## Configure the site

1. Open the **default profile's user `settings.json`**. Use **Open Jira Settings** in an unconfigured Jira pane, or run **Preferences: Open User Settings (JSON)** from the Command Palette in the default profile. For Cloud, `jira.baseUrl` is the only required setting. Use the `https://your-team.atlassian.net` site root, not a board or issue URL. Do not use the repository's `.vscode/settings.json`.

   ```json
   {
     "jira.baseUrl": "https://example.atlassian.net"
   }
   ```

2. For Data Center, use `"jira.deployment": "dataCenter"` and the installation URL, for example `"jira.baseUrl": "https://jira.example.org/jira"`. For either deployment, use the HTTPS **site URL**, not a REST endpoint. Do not include credentials, a query, or a fragment.
3. Optionally set `jira.pageSize` (default `50`, range `1`–`100`) or `jira.requestTimeoutMs` (default `30000`, range `1`–`120000`). The timeout applies to each HTTP request, including reading its response.

On macOS, the default file is `~/Library/Application Support/code-oss-dev/User/settings.json` when running `scripts/code.sh`, or `~/Library/Application Support/Code - OSS/User/settings.json` in the packaged app. If you launched with `--user-data-dir`, use **Open Jira Settings** rather than guessing the path.

## Connect from the Jira pane

**Jira Cloud uses your Atlassian account email and an API token.** There is no `jira.email` or `jira.apiToken` settings key. Create the token on the [Atlassian account API tokens page](https://id.atlassian.com/manage-profile/security/api-tokens). Prefer a scoped token that can read the current user and Jira issues.

1. Select **Jira → Connect to Jira** and check the site shown in the prompt.
2. Type the email of the Atlassian account that created the token in the first prompt and press **Enter** (**Return** on macOS).
3. Choose **API Token With Scopes** if you selected scopes when creating the token, or **API Token Without Scopes** otherwise.
4. Paste the API token into the masked prompt and press **Enter**. Do not enter your account password or add a `Basic` or `Bearer` prefix.

The service sends the email and token using HTTP Basic authentication over HTTPS. For a scoped token, it first discovers the Cloud ID at `/_edge/tenant_info` **without credentials**, then authenticates at the Atlassian API gateway. An unscoped token authenticates directly at the configured site. In both cases, the service verifies `/myself` before saving the credentials in secret storage. If Jira rejects the credentials, check the account email, token type, and expiry; the client does not retry the token against the other endpoint.

**Jira Data Center** asks only for a [personal access token](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html) and sends it as a bearer token. If you expected the Cloud email prompt but see only a token prompt, check that `jira.deployment` is not set to `dataCenter`. If the prompt explicitly asks for a *Cloud OAuth access token*, rebuild and relaunch the updated app. Existing stored OAuth credentials remain usable, but the pane does not start an OAuth sign-in or renew tokens.

## Browse issues

After connecting, **My active issues** groups your assigned, non-Done issues under their Jira parents. For example, an assigned subtask appears under its story and epic even when both belong to someone else. Those ancestors are labeled **Parent context** and excluded from the assigned count. The pane retains loaded results while hidden; it loads on first visibility and reloads after an explicit refresh, connecting with an account, or a Jira site configuration change. Use **Search Jira Issues** for flat custom JQL results and **Load More** for the next page. Submit an empty query to return to your active issues. Open an issue to see its details and comments. To reply, type in **Add a comment** and select **Post Comment**. The left arrow returns to the results without another search. **More Actions → Disconnect from Jira** clears the local credentials and results, but does not revoke the token at Atlassian.

When a search has no results, the pane verifies the stored account before displaying the empty state. If Jira rejects the credentials, the pane shows an error and a warning notification with **Reconnect to Jira**. The warning appears once until the user reconnects or disconnects in the pane, or the site changes. Tokens are not renewed automatically.

## Provision credentials from workbench code

Trusted code with an injected `IJiraService` can pass the Cloud credentials in memory instead of using the pane:

```typescript
async function provisionCloud(jira: IJiraService, site: JiraSite, email: string, apiToken: string, scoped: boolean, token: CancellationToken): Promise<void> {
	await jira.setCredentials(site, { email, apiToken, scoped }, token);
}
```

`site` contains `deployment` and `baseUrl` and must match the configured site. `setCredentials` verifies the account via `/myself` **before** storing the token. Provision once per site, not before each search. One account is active per site and deployment; provisioning another replaces it. Use `await jira.validateConnection(token)` to check the stored account and return its `id` and `displayName`.

Token acquisition and renewal are external to this service. When a token expires, provision its replacement the same way. `await jira.clearCredentials(site)` removes the local credential; it does not revoke the token at Atlassian. In the web workbench, secrets are in memory unless the embedder supplies a secret storage provider.

## Call Jira from another service

Add `IJiraService` to the consumer's constructor and let VS Code instantiate the consumer. Do not construct `JiraService` or `JiraApiClient`, register another Jira singleton, or pass credentials to issue-reading methods. The example uses relative imports as they would appear in `src/vs/workbench/contrib/<feature>/common/`.

```typescript
import { CancellationToken } from '../../../../base/common/cancellation.js';
import { IJiraService } from '../../../../platform/jira/common/jira.js';
import { JiraSearchRequest } from '../../../../platform/jira/common/jiraModels.js';

class ProjectIssueReader {
	constructor(@IJiraService private readonly jira: IJiraService) { }

	getIssue(key: string, token: CancellationToken) {
		return this.jira.getIssue(key, token);
	}

	async *getOpenIssues(token: CancellationToken) {
		const search: JiraSearchRequest = {
			jql: 'project = DEMO AND resolution IS EMPTY ORDER BY key ASC',
			fields: ['summary', 'status', 'assignee'],
			maxResults: 25,
		};
		let continuation: string | undefined;
		do {
			const page = await this.jira.getIssues({ ...search, continuation }, token);
			yield* page.issues;
			continuation = page.continuation;
		} while (continuation !== undefined);
	}
}
```

To fetch one issue, call `getIssue('DEMO-123', token)`. Call `getComments('DEMO-123', token)` for its visible comments across all pages, with bodies converted to plain text. For a single search page, call `jira.getIssues({ jql: 'project = DEMO' }, token)`. `maxResults` controls the **page size**, not the total number of matches. To continue, pass the returned `continuation` unchanged with the same site, account, JQL, and fields. Stop when it is absent; do not rely on `total`, which Cloud search does not return.

Every `JiraIssue` has an `id` and `key`. The selectable fields are `summary`, `created` (Unix time in milliseconds), `description`, `status`, `assignee`, `issueType`, `project`, and `parentKey`. Request `parentKey` in a search to follow the issue's immediate parent. Treat these fields as optional: a field may not have been requested, or the issue may have no value for it. Descriptions are plain text, including those converted from Atlassian Document Format.

**Failures:** Branch on `JiraError.code`, not the localized message. `credentials` means no usable credential is stored; `authentication` means the credential was rejected or the account no longer matches. `permission` means access was denied, while `notFound` can mean missing **or** not visible. A `rateLimited` error may include `retryAfterSeconds`; the client does not retry automatically. Pass the caller's `CancellationToken` through searches and lookups: cancellation propagates as a VS Code cancellation error, distinct from a Jira `timeout`.

### Post a comment

```typescript
const commentId = await jira.addComment('DEMO-123', 'Ready for review.', token);
```

In editor Chat, the built-in **Add Jira Comment** tool (`#jira/jiraAddComment`) uses the same service and credentials. After connecting Jira, ask in Agent mode: `Post "Ready for review." to Jira issue DEMO-123.` The confirmation shows the configured site, issue, and exact comment. On success the tool returns only the new comment ID; it never asks for a token in Chat.

Pass either an issue key or a numeric issue ID as a string (for example, `'10042'`). The service returns the created comment's ID. It accepts non-blank text, preserves line breaks, and sends an Atlassian Document Format body to Cloud or a string to Data Center.

The connected account needs permission to browse the issue and add comments. A scoped Cloud token also needs permission to write comments. Read-only credentials still work for searches and lookups. If a submission times out or is cancelled after dispatch, check the issue before retrying to avoid posting twice.
