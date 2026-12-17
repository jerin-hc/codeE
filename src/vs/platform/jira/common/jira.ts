/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../base/common/cancellation.js';
import { localize } from '../../../nls.js';
import { createDecorator } from '../../instantiation/common/instantiation.js';
import { JiraIssue, JiraSearchRequest, JiraSearchResult, JiraSite, JiraUser } from './jiraModels.js';

export const IJiraService = createDecorator<IJiraService>('jiraService');

export interface IJiraService {
	readonly _serviceBrand: undefined;
	/** Verify an existing Cloud OAuth access token or Data Center PAT and select its account for this site. */
	setCredentials(site: JiraSite, accessToken: string, token?: CancellationToken): Promise<void>;
	clearCredentials(site: JiraSite): Promise<void>;
	validateConnection(token?: CancellationToken): Promise<JiraUser>;
	getIssues(request: JiraSearchRequest, token?: CancellationToken): Promise<JiraSearchResult>;
	getIssue(issueKey: string, token?: CancellationToken): Promise<JiraIssue>;
}

const errorMessages = {
	configuration: localize('jira.configuration', "Configure a valid HTTPS Jira site, deployment, timeout, and page size."),
	credentials: localize('jira.credentials', "No valid credentials are available for this Jira site. Provision credentials again."),
	secretStorage: localize('jira.secretStorage', "Jira credentials could not be accessed in secret storage."),
	authentication: localize('jira.authentication', "Jira rejected the credentials. Provision credentials again."),
	permission: localize('jira.permission', "The Jira account does not have access to this resource."),
	notFound: localize('jira.notFound', "The Jira resource was not found or is not visible to this account."),
	invalidSearch: localize('jira.invalidSearch', "Check the Jira query, selected fields, page size, and continuation."),
	invalidIssueKey: localize('jira.invalidIssueKey', "Provide a Jira issue key such as PROJECT-123."),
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
