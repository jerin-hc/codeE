/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../base/common/cancellation.js';
import { localize } from '../../../nls.js';
import { createDecorator } from '../../instantiation/common/instantiation.js';
import { JiraCloudApiToken, JiraComment, JiraDevelopmentStatus, JiraIssue, JiraSearchRequest, JiraSearchResult, JiraSite, JiraUser } from './jiraModels.js';

export const IJiraService = createDecorator<IJiraService>('jiraService');

export interface IJiraService {
	readonly _serviceBrand: undefined;
	/** Verify a Cloud email/API token pair or an existing bearer token before selecting its account. */
	setCredentials(site: JiraSite, credentials: JiraCloudApiToken | string, token?: CancellationToken): Promise<void>;
	clearCredentials(site: JiraSite): Promise<void>;
	validateConnection(token?: CancellationToken): Promise<JiraUser>;
	getIssues(request: JiraSearchRequest, token?: CancellationToken): Promise<JiraSearchResult>;
	getIssue(issueKey: string, token?: CancellationToken): Promise<JiraIssue>;
	getComments(issueKey: string, token?: CancellationToken): Promise<readonly JiraComment[]>;
	/** Post a plain-text comment and return its Jira comment ID. */
	addComment(issueIdOrKey: string, comment: string, token?: CancellationToken): Promise<string>;
	getDevelopmentStatus(issueKeys: readonly string[], token?: CancellationToken): Promise<ReadonlyMap<string, JiraDevelopmentStatus>>;
}

const errorMessages = {
	configuration: localize('jira.configuration', "Configure a valid HTTPS Jira site, deployment, timeout, and page size."),
	cloudSite: localize('jira.cloudSite', "Set jira.baseUrl to your Jira Cloud site root, for example https://your-team.atlassian.net."),
	credentials: localize('jira.credentials', "No valid credentials are available for this Jira site. Provision credentials again."),
	secretStorage: localize('jira.secretStorage', "Jira credentials could not be accessed in secret storage."),
	authentication: localize('jira.authentication', "Jira rejected the credentials. Provision credentials again."),
	permission: localize('jira.permission', "The Jira account does not have access to this resource."),
	notFound: localize('jira.notFound', "The Jira resource was not found or is not visible to this account."),
	invalidSearch: localize('jira.invalidSearch', "Check the Jira query, selected fields, page size, and continuation."),
	invalidIssueKey: localize('jira.invalidIssueKey', "Provide a Jira issue key such as PROJECT-123."),
	invalidIssueIdOrKey: localize('jira.invalidIssueIdOrKey', "Provide a numeric Jira issue ID or an issue key such as PROJECT-123."),
	invalidComment: localize('jira.invalidComment', "Provide a valid, non-empty Jira comment."),
	rateLimited: localize('jira.rateLimited', "Jira is rate limiting requests. Try again later."),
	timeout: localize('jira.timeout', "The Jira request timed out."),
	network: localize('jira.network', "The Jira request could not reach the service."),
	server: localize('jira.server', "The Jira server could not complete the request."),
	http: localize('jira.http', "The Jira service returned an unexpected HTTP status."),
	invalidResponse: localize('jira.invalidResponse', "The Jira service returned an invalid response."),
};

export class JiraError extends Error {
	constructor(readonly code: keyof typeof errorMessages, readonly status?: number, readonly retryAfterSeconds?: number) {
		super(errorMessages[code]);
		this.name = 'JiraError';
	}
}
