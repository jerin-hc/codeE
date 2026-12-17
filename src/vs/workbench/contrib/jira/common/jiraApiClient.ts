/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { hashAsync } from '../../../../base/common/hash.js';
import { isObject, isUndefinedOrNull } from '../../../../base/common/types.js';
import { isUUID } from '../../../../base/common/uuid.js';
import { JiraError } from '../../../../platform/jira/common/jira.js';
import { JiraConfiguration, maxJiraPageSize } from '../../../../platform/jira/common/jiraConfiguration.js';
import { isJiraIssueIdOrKey, isJiraIssueKey, JiraComment, JiraDevelopmentStatus, JiraIssue, JiraIssueType, JiraSearchRequest, JiraSearchResult, JiraStatus, JiraUser } from '../../../../platform/jira/common/jiraModels.js';
import { IJiraCloudRequestService, isJiraCloudSite, requestJiraJson } from '../../../../platform/jira/common/jiraRequest.js';

const cloudGateway = 'https://api.atlassian.com';
const defaultFields = ['summary', 'created', 'status', 'assignee', 'issueType', 'project', 'description'] as const;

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

function timestamp(value: unknown): number {
	const result = Date.parse(text(value));
	if (!Number.isFinite(result)) {
		throw new JiraError('invalidResponse');
	}
	return result;
}

function named(value: unknown): { id: string; name: string } {
	const entry = record(value);
	return { id: identifier(entry.id), name: text(entry.name) };
}

function status(value: unknown): JiraStatus {
	const entry = record(value);
	return { ...named(entry), category: optional(entry.statusCategory, category => text(record(category).key)) };
}

function issueType(value: unknown): JiraIssueType {
	const entry = record(value);
	const subtask = entry.subtask ?? undefined;
	if (subtask !== undefined && typeof subtask !== 'boolean') {
		throw new JiraError('invalidResponse');
	}
	return { ...named(entry), subtask };
}

function user(value: unknown, deployment: JiraConfiguration['deployment']): JiraUser {
	const entry = record(value);
	return { id: identifier(deployment === 'cloud' ? entry.accountId : entry.key), displayName: text(entry.displayName) };
}

/** Project Atlassian Document Format into plain text; never expose or render its markup. */
function documentText(value: unknown, depth = 0): string {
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
	return node.content.map(child => documentText(child, depth + 1)).join(inline ? '' : '\n');
}

function issue(value: unknown, deployment: JiraConfiguration['deployment'], epicLinkField?: string): JiraIssue {
	const entry = record(value);
	const fields = record(entry.fields ?? {});
	return {
		id: identifier(entry.id),
		key: identifier(entry.key),
		summary: optional(fields.summary, text),
		created: optional(fields.created, timestamp),
		description: optional(fields.description, documentText),
		status: optional(fields.status, status),
		assignee: optional(fields.assignee, assignee => user(assignee, deployment)),
		issueType: optional(fields.issuetype, issueType),
		parentKey: optional(fields.parent, parent => identifier(record(parent).key)) ?? (epicLinkField ? optional(fields[epicLinkField], identifier) : undefined),
		project: optional(fields.project, project => ({ ...named(project), key: identifier(record(project).key) })),
	};
}

function wireField(field: typeof defaultFields[number] | 'parentKey'): string {
	if (field === 'parentKey') {
		return 'parent';
	}
	if (!defaultFields.includes(field)) {
		throw new JiraError('invalidSearch');
	}
	return field === 'issueType' ? 'issuetype' : field;
}

export class JiraApiClient {
	private readonly apiBase: string;

	constructor(private readonly config: JiraConfiguration, private readonly authorization: string, cloudId?: string, private readonly cloudRequest?: IJiraCloudRequestService) {
		if (config.deployment === 'cloud') {
			if (cloudId === undefined && cloudRequest) {
				this.apiBase = `${config.baseUrl}/rest/api/3`;
			} else if (cloudId && isUUID(cloudId)) {
				this.apiBase = `${cloudGateway}/ex/jira/${cloudId}/rest/api/3`;
			} else {
				throw new JiraError('credentials');
			}
		} else {
			this.apiBase = `${config.baseUrl}/rest/api/2`;
		}
	}

	private request(url: string, token: CancellationToken, body?: object): Promise<unknown> {
		const options = { url, authorization: this.authorization, timeoutMs: this.config.requestTimeoutMs, body };
		return this.cloudRequest ? this.cloudRequest.request(options, token) : requestJiraJson(options, token);
	}

	static async apiTokenCloudId(config: JiraConfiguration, scoped: boolean, transport: IJiraCloudRequestService, token: CancellationToken): Promise<string | undefined> {
		const site = new URL(config.baseUrl);
		if (!isJiraCloudSite(site) || site.pathname !== '/') {
			throw new JiraError('cloudSite');
		}
		if (!scoped) {
			return undefined;
		}
		const info = record(await transport.request({ url: `${site.origin}/_edge/tenant_info`, timeoutMs: config.requestTimeoutMs }, token));
		if (typeof info.cloudId !== 'string' || !isUUID(info.cloudId)) {
			throw new JiraError('invalidResponse');
		}
		return info.cloudId;
	}

	static async resolveCloudId(config: JiraConfiguration, accessToken: string, token: CancellationToken): Promise<string> {
		const resources = await requestJiraJson({ url: `${cloudGateway}/oauth/token/accessible-resources`, authorization: `Bearer ${accessToken}`, timeoutMs: config.requestTimeoutMs }, token);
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
		return user(await this.request(`${this.apiBase}/myself`, token), this.config.deployment);
	}

	private async getEpicLinkField(token: CancellationToken): Promise<string | undefined> {
		const fields = await this.request(`${this.apiBase}/field`, token);
		if (!Array.isArray(fields)) {
			throw new JiraError('invalidResponse');
		}
		for (const value of fields) {
			const field = record(value);
			if (field.schema && record(field.schema).custom === 'com.pyxis.greenhopper.jira:gh-epic-link') {
				return identifier(field.id);
			}
		}
		return undefined;
	}

	async getIssue(key: string, token: CancellationToken): Promise<JiraIssue> {
		if (!isJiraIssueKey(key)) {
			throw new JiraError('invalidIssueKey');
		}
		const url = new URL(`${this.apiBase}/issue/${encodeURIComponent(key)}`);
		url.searchParams.set('fields', defaultFields.map(wireField).join(','));
		return issue(await this.request(url.href, token), this.config.deployment);
	}

	async getComments(key: string, token: CancellationToken): Promise<readonly JiraComment[]> {
		if (!isJiraIssueKey(key)) {
			throw new JiraError('invalidIssueKey');
		}
		const url = new URL(`${this.apiBase}/issue/${encodeURIComponent(key)}/comment`);
		url.searchParams.set('maxResults', String(this.config.pageSize));
		const comments: JiraComment[] = [];
		let total: number;
		do {
			CancellationToken.throwIfCanceled(token);
			url.searchParams.set('startAt', String(comments.length));
			const page = record(await this.request(url.href, token));
			total = integer(page.total);
			if (integer(page.startAt) !== comments.length || !Array.isArray(page.comments) || (!page.comments.length && comments.length < total)) {
				throw new JiraError('invalidResponse');
			}
			for (const value of page.comments) {
				const entry = record(value);
				comments.push({
					author: optional(entry.author, author => optional(record(author).displayName, text)),
					created: optional(entry.created, timestamp),
					body: documentText(entry.body),
				});
			}
		} while (comments.length < total);
		return comments;
	}

	async addComment(issueIdOrKey: string, comment: string, token: CancellationToken): Promise<string> {
		if (!isJiraIssueIdOrKey(issueIdOrKey)) {
			throw new JiraError('invalidIssueIdOrKey');
		}
		if (!comment.trim()) {
			throw new JiraError('invalidComment');
		}
		const body = this.config.deployment === 'cloud' ? {
			type: 'doc', version: 1,
			content: comment.split(/\r\n|\r|\n/).map(line => ({
				type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [],
			})),
		} : comment;
		const result = await this.request(`${this.apiBase}/issue/${encodeURIComponent(issueIdOrKey)}/comment`, token, { body });
		return identifier(record(result).id);
	}

	async getDevelopmentStatus(keys: readonly string[], accountId: string, token: CancellationToken): Promise<ReadonlyMap<string, JiraDevelopmentStatus>> {
		if (keys.length > maxJiraPageSize || keys.some(key => !isJiraIssueKey(key))) {
			throw new JiraError('invalidSearch');
		}
		if (!keys.length) {
			return new Map();
		}
		const matches = async (predicate: string) => {
			const jql = `key in (${keys.join(',')}) AND ${predicate}`;
			const found = new Set<string>();
			let complete = false;
			let continuation: string | undefined;
			try {
				do {
					CancellationToken.throwIfCanceled(token);
					const page = await this.getIssues({ jql, fields: [], maxResults: keys.length, continuation }, accountId, token, true);
					for (const issue of page.issues) {
						found.add(issue.key.toUpperCase());
					}
					continuation = page.continuation;
				} while (continuation !== undefined);
				complete = true;
			} catch (error) {
				if (!(error instanceof JiraError)) {
					throw error;
				}
			}
			// Preserve matches from completed pages, but never infer absence from an incomplete search.
			return (key: string) => found.has(key.toUpperCase()) ? true : complete ? false : undefined;
		};
		const customSignal = async (id: number | undefined) => {
			if (id === undefined || !Number.isSafeInteger(id) || id < 1) {
				return undefined;
			}
			const yes = await matches(`cf[${id}] = 1`);
			const no = keys.some(key => yes(key) === false) ? await matches(`cf[${id}] = 0`) : undefined;
			return (key: string) => yes(key) ? true : no?.(key) ? false : undefined;
		};
		const cloud = this.config.deployment === 'cloud';
		const fields = this.config.developmentFields?.[this.config.baseUrl];
		const [commits, prs, open, branch, merged] = await Promise.all([
			cloud ? matches('development[commits].all > 0') : undefined,
			cloud ? matches('development[pullrequests].all > 0') : undefined,
			cloud ? matches('development[pullrequests].open > 0') : undefined,
			customSignal(fields?.branchCreated),
			customSignal(fields?.prMerged),
		]);
		CancellationToken.throwIfCanceled(token);
		return new Map(keys.map(key => [key, {
			branchCreated: branch?.(key), hasCommit: commits?.(key), hasPullRequest: prs?.(key),
			hasOpenPullRequest: open?.(key), hasMergedPullRequest: merged?.(key),
		}]));
	}

	async getIssues(search: JiraSearchRequest, accountId: string, token: CancellationToken, rejectWarnings = false): Promise<JiraSearchResult> {
		const maxResults = search.maxResults ?? this.config.pageSize;
		if (!search.jql.trim() || !Number.isInteger(maxResults) || maxResults < 1 || maxResults > maxJiraPageSize) {
			throw new JiraError('invalidSearch');
		}
		const fields = (search.fields ?? defaultFields).map(wireField);
		// Data Center stores story-to-epic links in a site-specific Jira Software field.
		const epicLinkField = this.config.deployment === 'dataCenter' && fields.includes('parent') ? await this.getEpicLinkField(token) : undefined;
		if (epicLinkField) {
			fields.push(epicLinkField);
		}
		if (!fields.length) {
			// Cloud enhanced search otherwise returns IDs only, but JiraIssue also requires the key.
			fields.push('key');
		}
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
		const data = record(await this.request(`${this.apiBase}/${cloud ? 'search/jql' : 'search'}`, token, {
			jql: search.jql, fields, maxResults, ...(cloud ? { nextPageToken: cursor } : { startAt }),
		}));
		if (!Array.isArray(data.issues) || (rejectWarnings && Array.isArray(data.warningMessages) && data.warningMessages.length)) {
			throw new JiraError('invalidResponse');
		}
		const issues = data.issues.map(entry => issue(entry, this.config.deployment, epicLinkField));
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
