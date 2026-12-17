/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { raceCancellationError } from '../../../../base/common/async.js';
import { CancellationToken } from '../../../../base/common/cancellation.js';
import { hashAsync } from '../../../../base/common/hash.js';
import { isObject } from '../../../../base/common/types.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IJiraService, JiraError } from '../../../../platform/jira/common/jira.js';
import { normalizeJiraSite, readJiraConfiguration } from '../../../../platform/jira/common/jiraConfiguration.js';
import { JiraIssue, JiraSearchRequest, JiraSearchResult, JiraSite, JiraUser } from '../../../../platform/jira/common/jiraModels.js';
import { ISecretStorageService } from '../../../../platform/secrets/common/secrets.js';
import { JiraApiClient } from './jiraApiClient.js';

interface StoredCredentials extends JiraSite {
	readonly accountId: string;
	readonly accessToken: string;
	readonly cloudId?: string;
}

function isBearerToken(value: unknown): value is string {
	return typeof value === 'string' && /^[a-zA-Z0-9._~+/-]+=*$/.test(value) && !/\s/.test(value);
}

function isStoredCredentials(value: unknown, site: JiraSite): value is StoredCredentials {
	return isObject(value)
		&& 'baseUrl' in value && value.baseUrl === site.baseUrl
		&& 'deployment' in value && value.deployment === site.deployment
		&& 'accountId' in value && typeof value.accountId === 'string' && !!value.accountId
		&& 'accessToken' in value && isBearerToken(value.accessToken)
		&& (site.deployment !== 'cloud' || ('cloudId' in value && typeof value.cloudId === 'string'));
}

async function secretKey(site: JiraSite): Promise<string> {
	// Secret storage traces key names, so keep site and account information out of them.
	return `jira.credentials.${await hashAsync(JSON.stringify([site.deployment, site.baseUrl]))}`;
}

async function accessSecretStorage<T>(operation: Promise<T>): Promise<T> {
	try {
		return await operation;
	} catch {
		throw new JiraError('secretStorage');
	}
}

export class JiraService implements IJiraService {
	declare readonly _serviceBrand: undefined;

	constructor(
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ISecretStorageService private readonly secretStorageService: ISecretStorageService,
	) { }

	async setCredentials(site: JiraSite, accessToken: string, token = CancellationToken.None): Promise<void> {
		CancellationToken.throwIfCanceled(token);
		const config = readJiraConfiguration(this.configurationService);
		const target = normalizeJiraSite(site);
		if (target.baseUrl !== config.baseUrl || target.deployment !== config.deployment) {
			throw new JiraError('configuration');
		}
		if (!isBearerToken(accessToken)) {
			throw new JiraError('credentials');
		}
		const cloudId = target.deployment === 'cloud' ? await JiraApiClient.resolveCloudId(config, accessToken, token) : undefined;
		const account = await new JiraApiClient(config, accessToken, cloudId).getCurrentUser(token);
		const credentials: StoredCredentials = { ...target, accountId: account.id, accessToken, cloudId };
		const key = await secretKey(target);
		CancellationToken.throwIfCanceled(token);
		await accessSecretStorage(this.secretStorageService.set(key, JSON.stringify(credentials)));
	}

	async clearCredentials(site: JiraSite): Promise<void> {
		const key = await secretKey(normalizeJiraSite(site));
		await accessSecretStorage(this.secretStorageService.delete(key));
	}

	async validateConnection(token = CancellationToken.None): Promise<JiraUser> {
		const { client, accountId } = await this.connection(token);
		const account = await client.getCurrentUser(token);
		if (account.id !== accountId) {
			throw new JiraError('authentication');
		}
		return account;
	}

	async getIssues(request: JiraSearchRequest, token = CancellationToken.None): Promise<JiraSearchResult> {
		const { client, accountId } = await this.connection(token);
		return client.getIssues(request, accountId, token);
	}

	async getIssue(issueKey: string, token = CancellationToken.None): Promise<JiraIssue> {
		const { client } = await this.connection(token);
		return client.getIssue(issueKey, token);
	}

	private async connection(token: CancellationToken): Promise<{ client: JiraApiClient; accountId: string }> {
		CancellationToken.throwIfCanceled(token);
		const config = readJiraConfiguration(this.configurationService);
		const key = await secretKey(config);
		const stored = await raceCancellationError(accessSecretStorage(this.secretStorageService.get(key)), token);
		if (!stored) {
			throw new JiraError('credentials');
		}
		let credentials: unknown;
		try {
			credentials = JSON.parse(stored);
		} catch {
			throw new JiraError('credentials');
		}
		if (!isStoredCredentials(credentials, config)) {
			throw new JiraError('credentials');
		}
		return { client: new JiraApiClient(config, credentials.accessToken, credentials.cloudId), accountId: credentials.accountId };
	}
}
