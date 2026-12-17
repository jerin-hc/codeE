/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { disposableTimeout } from '../../../../base/common/async.js';
import { CancellationToken, CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { hashAsync } from '../../../../base/common/hash.js';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { isObject, isUndefinedOrNull } from '../../../../base/common/types.js';
import { isUUID } from '../../../../base/common/uuid.js';
import { createCancellableFetch } from '../../../../base/parts/request/common/fetch.js';
import { parseRetryAfter } from '../../../../platform/github/common/client/headers.js';
import { parseResponseJson, readBoundedResponse } from '../../../../platform/github/common/responseReader.js';
import { JiraError } from '../../../../platform/jira/common/jira.js';
import { JiraConfiguration, maxJiraPageSize } from '../../../../platform/jira/common/jiraConfiguration.js';
import { JiraIssue, JiraSearchRequest, JiraSearchResult, JiraUser } from '../../../../platform/jira/common/jiraModels.js';

const request = createCancellableFetch((input, init) => globalThis.fetch(input, init));
const maxResponseBytes = 8 * 1024 * 1024;
const cloudGateway = 'https://api.atlassian.com';
const defaultFields = ['summary', 'status', 'assignee', 'issueType', 'project', 'description'] as const;

async function requestJson(url: string, accessToken: string, timeoutMs: number, token: CancellationToken, body?: object): Promise<unknown> {
	CancellationToken.throwIfCanceled(token);
	const lifetime = new DisposableStore();
	const source = lifetime.add(new CancellationTokenSource(token));
	disposableTimeout(() => source.cancel(), timeoutMs, lifetime);
	try {
		const response = await request(url, {
			method: body ? 'POST' : 'GET',
			headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}`, ...(body && { 'Content-Type': 'application/json' }) },
			body: body ? JSON.stringify(body) : undefined,
			redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
		}, source.token, lifetime);
		if (!response.ok) {
			const status = response.status;
			switch (status) {
				case 400: throw new JiraError(body ? 'invalidSearch' : 'http', status);
				case 401: throw new JiraError('authentication', status);
				case 403: throw new JiraError('permission', status);
				case 404: throw new JiraError('notFound', status);
				case 408: case 504: throw new JiraError('timeout', status);
				case 429: throw new JiraError('rateLimited', status, parseRetryAfter(response.headers.get('Retry-After'), Date.now()));
				default: throw new JiraError(status >= 500 ? 'server' : 'http', status);
			}
		}
		const { bytes, truncated } = await readBoundedResponse(response, maxResponseBytes, source.token);
		if (truncated) {
			throw new JiraError('invalidResponse');
		}
		return parseResponseJson(new TextDecoder().decode(bytes), () => new JiraError('invalidResponse'));
	} catch (error) {
		CancellationToken.throwIfCanceled(token);
		if (source.token.isCancellationRequested) {
			throw new JiraError('timeout');
		}
		throw error instanceof JiraError ? error : new JiraError('network');
	} finally {
		source.cancel();
		lifetime.dispose();
	}
}

function record(value: unknown): Record<string, unknown> {
	if (!isObject(value)) {
		throw new JiraError('invalidResponse');
	}
	return value as Record<string, unknown>;
}

function text(value: unknown): string {
	if (typeof value !== 'string') {
		throw new JiraError('invalidResponse');
	}
	return value;
}

function identifier(value: unknown): string {
	if (typeof value !== 'string' || value.length === 0) {
		throw new JiraError('invalidResponse');
	}
	return value;
}

function optional<T>(value: unknown, parse: (value: unknown) => T): T | undefined {
	return isUndefinedOrNull(value) ? undefined : parse(value);
}

function integer(value: unknown): number {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
		throw new JiraError('invalidResponse');
	}
	return value;
}

function named(value: unknown): { id: string; name: string } {
	const entry = record(value);
	return { id: identifier(entry.id), name: text(entry.name) };
}

function user(value: unknown, deployment: JiraConfiguration['deployment']): JiraUser {
	const entry = record(value);
	return { id: identifier(deployment === 'cloud' ? entry.accountId : entry.key), displayName: text(entry.displayName) };
}

/** Project Atlassian Document Format into plain text; never expose or render its markup. */
function descriptionText(value: unknown, depth = 0): string {
	if (depth === 0 && typeof value === 'string') {
		return value;
	}
	const node = record(value);
	const type = text(node.type);
	if (depth > 64 || (depth === 0 && type !== 'doc')) {
		throw new JiraError('invalidResponse');
	}
	switch (type) {
		case 'text': return text(node.text);
		case 'hardBreak': return '\n';
		case 'mention': return text(record(node.attrs).text ?? '');
		case 'emoji': return text(record(node.attrs).text ?? record(node.attrs).shortName ?? '');
		case 'inlineCard': return text(record(node.attrs).url);
	}
	if (node.content === undefined && depth > 0) {
		return '';
	}
	if (!Array.isArray(node.content)) {
		throw new JiraError('invalidResponse');
	}
	const inline = type === 'paragraph' || type === 'heading' || type === 'codeBlock';
	return node.content.map(child => descriptionText(child, depth + 1)).join(inline ? '' : '\n');
}

function issue(value: unknown, deployment: JiraConfiguration['deployment']): JiraIssue {
	const entry = record(value);
	const fields = record(entry.fields ?? {});
	return {
		id: identifier(entry.id),
		key: identifier(entry.key),
		summary: optional(fields.summary, text),
		description: optional(fields.description, descriptionText),
		status: optional(fields.status, named),
		assignee: optional(fields.assignee, assignee => user(assignee, deployment)),
		issueType: optional(fields.issuetype, named),
		project: optional(fields.project, project => ({ ...named(project), key: identifier(record(project).key) })),
	};
}

function wireField(field: typeof defaultFields[number]): string {
	if (!defaultFields.includes(field)) {
		throw new JiraError('invalidSearch');
	}
	return field === 'issueType' ? 'issuetype' : field;
}

export class JiraApiClient {
	private readonly apiBase: string;

	constructor(private readonly config: JiraConfiguration, private readonly accessToken: string, cloudId?: string) {
		if (config.deployment === 'cloud') {
			if (!cloudId || !isUUID(cloudId)) {
				throw new JiraError('credentials');
			}
			this.apiBase = `${cloudGateway}/ex/jira/${cloudId}/rest/api/3`;
		} else {
			this.apiBase = `${config.baseUrl}/rest/api/2`;
		}
	}

	static async resolveCloudId(config: JiraConfiguration, accessToken: string, token: CancellationToken): Promise<string> {
		const resources = await requestJson(`${cloudGateway}/oauth/token/accessible-resources`, accessToken, config.requestTimeoutMs, token);
		if (!Array.isArray(resources)) {
			throw new JiraError('invalidResponse');
		}
		for (const resource of resources) {
			const { id, url } = record(resource);
			if (text(url).replace(/\/+$/, '') === config.baseUrl) {
				if (typeof id !== 'string' || !isUUID(id)) {
					throw new JiraError('invalidResponse');
				}
				return id;
			}
		}
		throw new JiraError('permission');
	}

	async getCurrentUser(token: CancellationToken): Promise<JiraUser> {
		return user(await requestJson(`${this.apiBase}/myself`, this.accessToken, this.config.requestTimeoutMs, token), this.config.deployment);
	}

	async getIssue(key: string, token: CancellationToken): Promise<JiraIssue> {
		if (!/^[a-z][a-z0-9_]*-[1-9]\d*$/i.test(key)) {
			throw new JiraError('invalidIssueKey');
		}
		const url = new URL(`${this.apiBase}/issue/${encodeURIComponent(key)}`);
		url.searchParams.set('fields', defaultFields.map(wireField).join(','));
		return issue(await requestJson(url.href, this.accessToken, this.config.requestTimeoutMs, token), this.config.deployment);
	}

	async getIssues(search: JiraSearchRequest, accountId: string, token: CancellationToken): Promise<JiraSearchResult> {
		const maxResults = search.maxResults ?? this.config.pageSize;
		if (!search.jql.trim() || !Number.isInteger(maxResults) || maxResults < 1 || maxResults > maxJiraPageSize) {
			throw new JiraError('invalidSearch');
		}
		const fields = (search.fields ?? defaultFields).map(wireField);
		const prefix = `${await hashAsync(JSON.stringify([this.apiBase, accountId, search.jql, fields]))}:`;
		if (search.continuation !== undefined && (!search.continuation.startsWith(prefix) || search.continuation.length === prefix.length)) {
			throw new JiraError('invalidSearch');
		}
		const cursor = search.continuation?.slice(prefix.length);
		const cloud = this.config.deployment === 'cloud';
		const startAt = Number(cursor ?? 0);
		if (!cloud && cursor !== undefined && (!/^\d+$/.test(cursor) || !Number.isSafeInteger(startAt))) {
			throw new JiraError('invalidSearch');
		}
		const data = record(await requestJson(`${this.apiBase}/${cloud ? 'search/jql' : 'search'}`, this.accessToken, this.config.requestTimeoutMs, token, {
			jql: search.jql, fields, maxResults, ...(cloud ? { nextPageToken: cursor } : { startAt }),
		}));
		if (!Array.isArray(data.issues)) {
			throw new JiraError('invalidResponse');
		}
		const issues = data.issues.map(entry => issue(entry, this.config.deployment));
		if (cloud) {
			const next = optional(data.nextPageToken, identifier);
			if ((data.isLast !== undefined && typeof data.isLast !== 'boolean') || (data.isLast === false && !next) || (next && next === cursor && !data.isLast)) {
				throw new JiraError('invalidResponse');
			}
			return { issues, continuation: !data.isLast && next ? prefix + next : undefined };
		}
		const total = data.total === undefined ? undefined : integer(data.total);
		const pageSize = integer(data.maxResults);
		const next = startAt + issues.length;
		if (integer(data.startAt) !== startAt || !pageSize || (total !== undefined && next < total && !issues.length)) {
			throw new JiraError('invalidResponse');
		}
		const hasNext = total === undefined ? issues.length >= pageSize : next < total;
		return { issues, total, continuation: hasNext ? prefix + next : undefined };
	}
}
