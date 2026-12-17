<!-- Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. See License.txt in the project root for license information. -->

# Jira service: architecture and usage

`IJiraService` lets VS Code workbench services search Jira with JQL and fetch an issue by key. It is an internal, read-only integration for Jira Cloud and Jira Data Center, not an extension API. The built-in [Jira pane](../docs/jira-architecture.md) is a consumer: configure the site in user settings, then use **Connect to Jira** in the pane or provision credentials from trusted workbench code.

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
| [`jira.ts`](../src/vs/platform/jira/common/jira.ts) and [`jiraModels.ts`](../src/vs/platform/jira/common/jiraModels.ts) | The public service identifier, method signatures, `JiraError`, and normalized issue, user, and search types. Consumers import from this layer. |
| [`jiraConfiguration.ts`](../src/vs/platform/jira/common/jiraConfiguration.ts) | Defines the settings schema and validates the site, page size, and timeout. |
| [`jiraService.ts`](../src/vs/workbench/contrib/jira/common/jiraService.ts) | Resolves the configured site for each operation. Uses `IConfigurationService` and `ISecretStorageService` to keep credentials separate from settings. |
| [`jiraApiClient.ts`](../src/vs/workbench/contrib/jira/common/jiraApiClient.ts) | Selects the deployment-specific endpoints, sends cancellable requests, and translates responses and errors. Only this layer handles Jira's wire format. |
| [`jira.contribution.ts`](../src/vs/workbench/contrib/jira/common/jira.contribution.ts) | Registers the settings and `registerSingleton(IJiraService, JiraService, InstantiationType.Delayed)`. The [existing Jira entry point](../src/vs/workbench/contrib/jira/browser/jira.contribution.ts) imports it for both desktop and web. Registration makes no network request. |

| Deployment | API base | Search | Account and individual issue |
| --- | --- | --- | --- |
| Cloud, scoped API token | `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3` | `POST /search/jql`, using a page token | `GET /myself`, `GET /issue/{key}` |
| Cloud, unscoped API token | `{jira.baseUrl}/rest/api/3` | `POST /search/jql`, using a page token | `GET /myself`, `GET /issue/{key}` |
| Data Center | `{jira.baseUrl}/rest/api/2` | `POST /search`, using an offset | `GET /myself`, `GET /issue/{key}` |

Requests run locally, not on the remote workspace host. On desktop, Cloud API-token requests run in the local shared process so they do not depend on browser CORS. The [Cloud transport](../src/vs/platform/jira/common/jiraRequest.ts) limits requests to Jira Cloud tenant discovery and read APIs. The web workbench is subject to browser CORS rules; if the site blocks the request, use the desktop app. Requests do not follow redirects or send browser cookies.

## Configure the site

1. In the **default profile's user `settings.json`**, add the Jira site. Cloud is the default deployment. This is an application setting; do not put it in the repository's `.vscode/settings.json`.

   ```json
   {
     "jira.baseUrl": "https://example.atlassian.net"
   }
   ```

2. For Data Center, use `"jira.deployment": "dataCenter"` and the installation URL, for example `"jira.baseUrl": "https://jira.example.org/jira"`. For either deployment, use the HTTPS **site URL**, not a REST endpoint. Do not include credentials, a query, or a fragment.
3. Optionally set `jira.pageSize` (default `50`, range `1`–`100`) or `jira.requestTimeoutMs` (default `30000`, range `1`–`120000`). The timeout applies to each HTTP request, including reading its response.

## Provision credentials

For **Cloud**, create an [Atlassian account API token](https://id.atlassian.com/manage-profile/security/api-tokens). Prefer a scoped token with permission to read the current user and Jira issues. In **Connect to Jira**, enter the email of the account that created the token. Choose **API Token With Scopes** if you selected scopes when you created it, or **API Token Without Scopes** otherwise. For scoped tokens the client looks up the Cloud ID at `/_edge/tenant_info` without credentials. It does not try the token against a different endpoint if verification fails. For **Data Center**, use a [personal access token](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html) for an account that can browse the intended projects; no email is needed.

Check the displayed site and paste the token, without a prefix, in the masked prompt. The pane opens **My Open Issues** once connected. Never put credentials in `settings.json`, source code, or logs. Existing provisioned OAuth credentials remain usable; the pane does not acquire or renew OAuth tokens.

Alternatively, pass the token value in memory from trusted provisioning code with an injected `IJiraService`:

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

To fetch one issue, call `getIssue('DEMO-123', token)`. For a single search page, call `jira.getIssues({ jql: 'project = DEMO' }, token)`. `maxResults` controls the **page size**, not the total number of matches. To continue, pass the returned `continuation` unchanged with the same site, account, JQL, and fields. Stop when it is absent; do not rely on `total`, which Cloud search does not return.

Every `JiraIssue` has an `id` and `key`. The selectable fields are `summary`, `description`, `status`, `assignee`, `issueType`, and `project`. Treat them as optional: a field may not have been requested, or the issue may have no value for it. Descriptions are plain text, including those converted from Atlassian Document Format.

**Failures:** Branch on `JiraError.code`, not the localized message. `credentials` means no usable credential is stored; `authentication` means the credential was rejected or the account no longer matches. `permission` means access was denied, while `notFound` can mean missing **or** not visible. A `rateLimited` error may include `retryAfterSeconds`; the client does not retry automatically. Pass the caller's `CancellationToken` through searches and lookups: cancellation propagates as a VS Code cancellation error, distinct from a Jira `timeout`.
