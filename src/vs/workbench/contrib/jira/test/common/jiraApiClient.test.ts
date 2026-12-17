/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { JiraError } from '../../../../../platform/jira/common/jira.js';
import { JiraConfiguration } from '../../../../../platform/jira/common/jiraConfiguration.js';
import { JiraApiClient } from '../../common/jiraApiClient.js';

suite('JiraApiClient development status', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	const config: JiraConfiguration = { deployment: 'cloud', baseUrl: 'https://example.atlassian.net', pageSize: 50, requestTimeoutMs: 1000 };

	test('follows search continuations, distinguishes zero from empty, and isolates rejected signals', async () => {
		const keys = ['DEMO-1', 'DEMO-2', 'DEMO-3'];
		const client = new JiraApiClient({ ...config, developmentFields: { [config.baseUrl]: { prMerged: 123, branchCreated: 456 } } }, 'test', undefined, {
			_serviceBrand: undefined,
			request: async ({ body }) => {
				assert.ok(body && 'jql' in body && typeof body.jql === 'string');
				assert.deepStrictEqual('fields' in body && body.fields, ['key']);
				const prefix = 'key in (DEMO-1,DEMO-2,DEMO-3) AND ';
				assert.ok(body.jql.startsWith(prefix));
				const page = (...indices: number[]) => ({ issues: indices.map(i => ({ id: String(i), key: keys[i] })) });
				switch (body.jql.slice(prefix.length)) {
					case 'development[pullrequests].all > 0':
						return 'nextPageToken' in body && body.nextPageToken ? page(1) : { ...page(0), nextPageToken: 'next' };
					case 'development[pullrequests].open > 0': return page(1);
					case 'development[commits].all > 0':
						if ('nextPageToken' in body && body.nextPageToken) {
							throw new JiraError('permission', 403);
						}
						return { ...page(0), nextPageToken: 'next' };
					case 'cf[123] = 1': return page(0);
					case 'cf[123] = 0': return page(1);
					case 'cf[456] = 1': return { ...page(), warningMessages: ['Field unavailable'] };
					default: throw new Error('Unexpected development query');
				}
			},
		});
		const result = await client.getDevelopmentStatus(keys, 'account', CancellationToken.None);
		assert.deepStrictEqual(Array.from(result.values()), [
			{ branchCreated: undefined, hasCommit: true, hasPullRequest: true, hasOpenPullRequest: false, hasMergedPullRequest: true },
			{ branchCreated: undefined, hasCommit: undefined, hasPullRequest: true, hasOpenPullRequest: true, hasMergedPullRequest: false },
			{ branchCreated: undefined, hasCommit: undefined, hasPullRequest: false, hasOpenPullRequest: false, hasMergedPullRequest: undefined },
		]);
	});

	test('does not send Cloud predicates or field IDs from another site to Data Center', async () => {
		const client = new JiraApiClient({ ...config, deployment: 'dataCenter', developmentFields: { 'https://other.example': { prMerged: 123 } } }, 'test', undefined, {
			_serviceBrand: undefined, request: () => assert.fail('Unexpected request'),
		});
		const result = await client.getDevelopmentStatus(['DEMO-1'], 'account', CancellationToken.None);
		assert.deepStrictEqual(result.get('DEMO-1'), {
			branchCreated: undefined, hasCommit: undefined, hasPullRequest: undefined, hasOpenPullRequest: undefined, hasMergedPullRequest: undefined,
		});
		await assert.rejects(client.getDevelopmentStatus(['invalid key'], 'account', CancellationToken.None), (error: Error) => error instanceof JiraError && error.code === 'invalidSearch');
	});
});
