/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { JiraError } from '../../../../../platform/jira/common/jira.js';
import { JiraConfiguration } from '../../../../../platform/jira/common/jiraConfiguration.js';
import { JiraCloudRequestService } from '../../../../../platform/jira/common/jiraRequest.js';
import { JiraApiClient } from '../../common/jiraApiClient.js';

suite('JiraApiClient issue parents', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	for (const deployment of ['cloud', 'dataCenter'] as const) {
		test(`reads ${deployment} hierarchy fields without guessing the Epic Link field ID`, async () => {
			const config = { deployment, baseUrl: 'https://example.atlassian.net', pageSize: 50, requestTimeoutMs: 1000 };
			const client = new JiraApiClient(config, 'test', undefined, {
				_serviceBrand: undefined,
				request: async ({ url, body }) => {
					if (url.endsWith('/rest/api/2/field')) {
						return [{ id: 'customfield_12345', schema: { custom: 'com.pyxis.greenhopper.jira:gh-epic-link' } }];
					}
					assert.deepStrictEqual(body, {
						jql: 'project = DEMO', maxResults: 50,
						...(deployment === 'cloud' ? { fields: ['parent'], nextPageToken: undefined } : { fields: ['parent', 'customfield_12345'], startAt: 0 }),
					});
					return { startAt: 0, total: 3, maxResults: 50, issues: [
						{ id: '1', key: 'DEMO-1', fields: {} },
						{ id: '2', key: 'DEMO-2', fields: deployment === 'cloud' ? { parent: { key: 'DEMO-1' } } : { customfield_12345: 'DEMO-1' } },
						{ id: '3', key: 'DEMO-3', fields: { parent: { key: 'DEMO-2' }, customfield_12345: 'DEMO-1' } },
					] };
				},
			});
			const page = await client.getIssues({ jql: 'project = DEMO', fields: ['parentKey'] }, 'account', CancellationToken.None);
			assert.deepStrictEqual(page.issues.map(issue => issue.parentKey), [undefined, 'DEMO-1', 'DEMO-2']);
		});
	}
});

suite('JiraApiClient comments', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	const config: JiraConfiguration = { deployment: 'cloud', baseUrl: 'https://example.atlassian.net', pageSize: 50, requestTimeoutMs: 1000 };
	const cloudId = '12345678-1234-1234-1234-123456789abc';
	const comment = ' First line\r\n\r\n<last line> ';

	for (const deployment of ['cloud', 'dataCenter'] as const) {
		test(`reads every page of ${deployment} comments as plain text`, async () => {
			const read = async ({ url, body }: { url: string; body?: object }) => {
				const target = new URL(url);
				const startAt = Number(target.searchParams.get('startAt'));
				assert.deepStrictEqual([target.pathname, target.searchParams.get('maxResults'), body], [
					`/rest/api/${deployment === 'cloud' ? '3' : '2'}/issue/DEMO-1/comment`, '50', undefined,
				]);
				assert.ok(startAt === 0 || startAt === 1);
				return { startAt, total: 2, comments: [startAt ? { body: 'Second' } : {
					author: { displayName: 'Alex' }, created: '2025-01-02T03:04:00Z',
					body: deployment === 'cloud' ? { type: 'doc', content: [
						{ type: 'paragraph', content: [{ type: 'text', text: 'First' }] },
						{ type: 'paragraph', content: [{ type: 'text', text: '<line>' }] },
					] } : 'First\n<line>',
				}] };
			};
			const transport = deployment === 'cloud' ? new JiraCloudRequestService(read) : { _serviceBrand: undefined, request: read };
			const client = new JiraApiClient({ ...config, deployment }, 'Basic test', undefined, transport);
			assert.deepStrictEqual(await client.getComments('DEMO-1', CancellationToken.None), [
				{ author: 'Alex', created: Date.parse('2025-01-02T03:04:00Z'), body: 'First\n<line>' },
				{ author: undefined, created: undefined, body: 'Second' },
			]);
		});
	}

	test('rejects a comment page that makes no progress', async () => {
		const client = new JiraApiClient(config, 'Basic test', undefined, new JiraCloudRequestService(async () => ({ startAt: 0, total: 1, comments: [] })));
		await assert.rejects(client.getComments('DEMO-1', CancellationToken.None), { code: 'invalidResponse' });
	});

	for (const scoped of [false, true]) {
		test(`posts a multiline Cloud comment with a ${scoped ? 'scoped' : 'site'} token`, async () => {
			const base = scoped ? `https://api.atlassian.com/ex/jira/${cloudId}` : config.baseUrl;
			const target = scoped ? 'DEMO-123' : '10042';
			const transport = new JiraCloudRequestService(async ({ url, body }) => {
				assert.deepStrictEqual({ url, body }, {
					url: `${base}/rest/api/3/issue/${target}/comment`,
					body: { body: { type: 'doc', version: 1, content: [
						{ type: 'paragraph', content: [{ type: 'text', text: ' First line' }] },
						{ type: 'paragraph', content: [] },
						{ type: 'paragraph', content: [{ type: 'text', text: '<last line> ' }] },
					] } },
				});
				return { id: '20001' };
			});
			const client = new JiraApiClient(config, 'Basic test', scoped ? cloudId : undefined, transport);
			assert.strictEqual(await client.addComment(target, comment, CancellationToken.None), '20001');
		});
	}

	test('posts the original text to a Data Center installation', async () => {
		const client = new JiraApiClient({ ...config, deployment: 'dataCenter', baseUrl: 'https://jira.example.org/jira' }, 'Bearer test', undefined, {
			_serviceBrand: undefined,
			request: async ({ url, body }) => {
				assert.deepStrictEqual({ url, body }, { url: 'https://jira.example.org/jira/rest/api/2/issue/10042/comment', body: { body: comment } });
				return { id: '20002' };
			},
		});
		assert.strictEqual(await client.addComment('10042', comment, CancellationToken.None), '20002');
	});

	test('rejects invalid targets and blank comments without making a request', async () => {
		const transport = new JiraCloudRequestService(() => assert.fail('Unexpected request'));
		const client = new JiraApiClient(config, 'Basic test', undefined, transport);
		await assert.rejects(client.addComment('DEMO-1/comment', comment, CancellationToken.None), { code: 'invalidIssueIdOrKey' });
		await assert.rejects(client.addComment('DEMO-1', ' \r\n\t', CancellationToken.None), { code: 'invalidComment' });
	});

	test('requires a comment ID in the creation response', async () => {
		const client = new JiraApiClient(config, 'Basic test', undefined, new JiraCloudRequestService(async () => ({})));
		await assert.rejects(client.addComment('DEMO-1', comment, CancellationToken.None), { code: 'invalidResponse' });
	});

	test('does not allow other issue writes through the Cloud transport', async () => {
		const transport = new JiraCloudRequestService(() => assert.fail('Unexpected request'));
		for (const path of ['DEMO-1', 'DEMO-1/transitions', 'DEMO-1/comment/42', 'DEMO-1/comment?expand=renderedBody', 'not-an-id/comment']) {
			await assert.rejects(transport.request({
				url: `${config.baseUrl}/rest/api/3/issue/${path}`, authorization: 'Basic test', timeoutMs: 1000, body: { body: comment },
			}, CancellationToken.None), { code: 'cloudSite' });
		}
	});
});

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
