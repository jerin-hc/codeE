/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { raceCancellationError } from '../../../../base/common/async.js';
import { encodeBase64, VSBuffer } from '../../../../base/common/buffer.js';
import { CancellationToken } from '../../../../base/common/cancellation.js';
import { hashAsync } from '../../../../base/common/hash.js';
import { isObject } from '../../../../base/common/types.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IJiraService, JiraError } from '../../../../platform/jira/common/jira.js';
import { JiraConfiguration, normalizeJiraSite, readJiraConfiguration } from '../../../../platform/jira/common/jiraConfiguration.js';
import { isJiraAccountEmail, JiraCloudApiToken, JiraComment, JiraDevelopmentStatus, JiraIssue, JiraSearchRequest, JiraSearchResult, JiraSite, JiraUser } from '../../../../platform/jira/common/jiraModels.js';
import { IJiraCloudRequestService } from '../../../../platform/jira/common/jiraRequest.js';
import { ISecretStorageService } from '../../../../platform/secrets/common/secrets.js';
import { JiraApiClient } from './jiraApiClient.js';

interface StoredCredentials extends JiraSite {
	readonly accountId: string;
	readonly accessToken: string;
	readonly email?: string;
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
		&& 'accessToken' in value
		&& (!('cloudId' in value) || typeof value.cloudId === 'string')
		&& ('email' in value
			? site.deployment === 'cloud' && isJiraAccountEmail(value.email) && isApiToken(value.accessToken)
			: isBearerToken(value.accessToken) && (site.deployment !== 'cloud' || 'cloudId' in value));
}

function isApiToken(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0 && !/[^!-~]/.test(value);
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
		@IJiraCloudRequestService private readonly cloudRequest: IJiraCloudRequestService,
	) { }

	async setCredentials(site: JiraSite, input: JiraCloudApiToken | string, token = CancellationToken.None): Promise<void> {
		CancellationToken.throwIfCanceled(token);
		const config = readJiraConfiguration(this.configurationService);
		const target = normalizeJiraSite(site);
		if (target.baseUrl !== config.baseUrl || target.deployment !== config.deployment) {
			throw new JiraError('configuration');
		}
		let accessToken: string;
		let email: string | undefined;
		let cloudId: string | undefined;
		if (typeof input === 'string') {
			if (!isBearerToken(input)) {
				throw new JiraError('credentials');
			}
			accessToken = input;
			cloudId = target.deployment === 'cloud' ? await JiraApiClient.resolveCloudId(config, accessToken, token) : undefined;
		} else {
			if (target.deployment !== 'cloud' || !isJiraAccountEmail(input.email) || !isApiToken(input.apiToken) || typeof input.scoped !== 'boolean') {
				throw new JiraError('credentials');
			}
			email = input.email;
			accessToken = input.apiToken;
			cloudId = await JiraApiClient.apiTokenCloudId(config, input.scoped, this.cloudRequest, token);
		}
		const account = await this.client(config, { accessToken, cloudId, email }).getCurrentUser(token);
		const credentials: StoredCredentials = { ...target, accountId: account.id, accessToken, cloudId, email };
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

	async getComments(issueKey: string, token = CancellationToken.None): Promise<readonly JiraComment[]> {
		const { client } = await this.connection(token);
		return client.getComments(issueKey, token);
	}

	async addComment(issueIdOrKey: string, comment: string, token = CancellationToken.None): Promise<string> {
		const { client } = await this.connection(token);
		return client.addComment(issueIdOrKey, comment, token);
	}

	async getDevelopmentStatus(issueKeys: readonly string[], token = CancellationToken.None): Promise<ReadonlyMap<string, JiraDevelopmentStatus>> {
		const { client, accountId } = await this.connection(token);
		return client.getDevelopmentStatus(issueKeys, accountId, token);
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
		return { client: this.client(config, credentials), accountId: credentials.accountId };
	}

	private client(config: JiraConfiguration, credentials: Pick<StoredCredentials, 'email' | 'accessToken' | 'cloudId'>): JiraApiClient {
		const { email, accessToken, cloudId } = credentials;
		return email
			? new JiraApiClient(config, `Basic ${encodeBase64(VSBuffer.fromString(`${email}:${accessToken}`))}`, cloudId, this.cloudRequest)
			: new JiraApiClient(config, `Bearer ${accessToken}`, cloudId);
	}
}
