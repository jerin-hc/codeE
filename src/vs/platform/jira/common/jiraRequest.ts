/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { disposableTimeout } from '../../../base/common/async.js';
import { CancellationToken, CancellationTokenSource } from '../../../base/common/cancellation.js';
import { DisposableStore } from '../../../base/common/lifecycle.js';
import { createCancellableFetch } from '../../../base/parts/request/common/fetch.js';
import { parseRetryAfter } from '../../github/common/client/headers.js';
import { parseResponseJson, readBoundedResponse } from '../../github/common/responseReader.js';
import { createDecorator } from '../../instantiation/common/instantiation.js';
import { JiraError } from './jira.js';
import { isJiraIssueIdOrKey } from './jiraModels.js';

export interface JiraRequest {
	readonly url: string;
	readonly authorization?: string;
	readonly timeoutMs: number;
	readonly body?: object;
}

const request = createCancellableFetch((input, init) => globalThis.fetch(input, init));

export async function requestJiraJson({ url, authorization, timeoutMs, body }: JiraRequest, token: CancellationToken): Promise<unknown> {
	CancellationToken.throwIfCanceled(token);
	const lifetime = new DisposableStore();
	const source = lifetime.add(new CancellationTokenSource(token));
	disposableTimeout(() => source.cancel(), timeoutMs, lifetime);
	try {
		const response = await request(url, {
			method: body ? 'POST' : 'GET',
			headers: { Accept: 'application/json', ...(authorization && { Authorization: authorization }), ...(body && { 'Content-Type': 'application/json' }) },
			body: body ? JSON.stringify(body) : undefined,
			redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
		}, source.token, lifetime);
		if (!response.ok) {
			const status = response.status;
			switch (status) {
				case 400:
					if (body && new URL(url).pathname.endsWith('/comment')) {
						throw new JiraError('invalidComment', status);
					}
					throw new JiraError(body ? 'invalidSearch' : 'http', status);
				case 401: throw new JiraError('authentication', status);
				case 403: throw new JiraError('permission', status);
				case 404: throw new JiraError('notFound', status);
				case 408: case 504: throw new JiraError('timeout', status);
				case 429: throw new JiraError('rateLimited', status, parseRetryAfter(response.headers.get('Retry-After'), Date.now()));
				default: throw new JiraError(status >= 500 ? 'server' : 'http', status);
			}
		}
		const { bytes, truncated } = await readBoundedResponse(response, 8 * 1024 * 1024, source.token);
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

export const IJiraCloudRequestService = createDecorator<IJiraCloudRequestService>('jiraCloudRequest');

export interface IJiraCloudRequestService {
	readonly _serviceBrand: undefined;
	request(options: JiraRequest, token: CancellationToken): Promise<unknown>;
}

export function isJiraCloudSite(url: URL): boolean {
	return url.protocol === 'https:' && !url.username && !url.password && !url.port && /^[a-z0-9-]+\.atlassian\.net$/.test(url.hostname);
}

export class JiraCloudRequestService implements IJiraCloudRequestService {
	declare readonly _serviceBrand: undefined;

	constructor(private readonly sendRequest = requestJiraJson) { }

	async request(options: JiraRequest, token: CancellationToken): Promise<unknown> {
		const url = URL.parse(options.url);
		if (!url || url.username || url.password || url.hash || !Number.isInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 120_000) {
			throw new JiraError('configuration');
		}
		const site = isJiraCloudSite(url);
		const discovery = site && url.pathname === '/_edge/tenant_info' && !options.authorization && !options.body && !url.search;
		const gatewayPath = url.origin === 'https://api.atlassian.com' ? /^\/ex\/jira\/[0-9a-f-]{36}(?<path>\/.*)$/i.exec(url.pathname)?.groups?.path : undefined;
		const apiPath = site ? url.pathname : gatewayPath ?? '';
		const issueRead = !options.body && /^\/rest\/api\/3\/(?:myself|issue\/[a-z][a-z0-9_]*-[1-9]\d*(?:\/comment)?)$/i.test(apiPath);
		const search = !!options.body && apiPath === '/rest/api/3/search/jql';
		const commentTarget = /^\/rest\/api\/3\/issue\/(?<idOrKey>[^/]+)\/comment$/.exec(apiPath)?.groups?.idOrKey;
		const addComment = !!options.body && !url.search && !!commentTarget && isJiraIssueIdOrKey(commentTarget);
		if (!discovery && !(options.authorization?.startsWith('Basic ') && (issueRead || search || addComment))) {
			throw new JiraError('cloudSite');
		}
		return this.sendRequest(options, token);
	}
}
