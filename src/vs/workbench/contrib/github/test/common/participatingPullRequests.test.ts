/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { mock, upcastPartial } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IPullRequestsClient } from '../../../../../platform/github/common/core/pullRequests.js';
import { Account } from '../../../../../platform/github/common/core/core.js';
import { IReviewsClient, Review } from '../../../../../platform/github/common/core/reviews.js';
import { ISearchClient, IssueSearchItem } from '../../../../../platform/github/common/core/search.js';
import { IUsersClient, User } from '../../../../../platform/github/common/core/users.js';
import { getParticipatingPullRequests } from '../../common/participatingPullRequests.js';

suite('Participating GitHub pull requests', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	function item(id: number): IssueSearchItem {
		const repository = `org/repo${id}`;
		const url = `https://github.com/${repository}/pull/1`;
		return {
			id, node_id: String(id), number: 1, title: `Change ${id}`, state: 'open',
			updated_at: `2026-01-0${id}T00:00:00Z`, html_url: url, user: null, score: 1,
			repository_url: `https://api.github.com/repos/${repository}`,
			pull_request: { url: null, html_url: url },
		};
	}

	const viewer = upcastPartial<User>({ id: 99, login: 'viewer' });

	function client(results: ReadonlyMap<string, IssueSearchItem[]>) {
		const search = new class extends mock<ISearchClient>() {
			override async issuesAndPullRequests(query: string) {
				const items = results.get(query);
				assert.ok(items, query);
				return { items, total_count: items.length, incomplete_results: false };
			}
		};
		const users = new class extends mock<IUsersClient>() {
			override async getAuthenticated() {
				return viewer;
			}
		};
		const pullRequests = new class extends mock<IPullRequestsClient>() {
			override async get() {
				return upcastPartial<Awaited<ReturnType<IPullRequestsClient['get']>>>({ draft: false, requested_reviewers: [] });
			}
		};
		const reviews = new class extends mock<IReviewsClient>() {
			override async list() {
				return [];
			}
		};
		return { search, users, pullRequests, reviews };
	}

	test('unions viewer-only searches, deduplicates across roles and preserves equal PR numbers in different repositories', async () => {
		const results = new Map<string, IssueSearchItem[]>([
			['is:pr is:open author:@me', [item(2)]],
			['is:pr is:open involves:@me', [item(1), { ...item(4), state: 'closed' }]],
			['is:pr is:open reviewed-by:@me', [item(2), item(1)]],
			['is:pr is:open review-requested:@me', [item(3), item(2), { ...item(5), pull_request: undefined }]],
		]);
		const result = await getParticipatingPullRequests(client(results), CancellationToken.None);
		assert.deepStrictEqual(result, {
			pullRequests: [
				{ ...item(3), participation: ['reviewRequested'], isDraft: false, reviewRequest: 'team', viewerReview: undefined },
				{ ...item(2), participation: ['author', 'reviewRequested', 'reviewer'], isDraft: false, reviewRequest: 'team', viewerReview: undefined },
				{ ...item(1), participation: ['reviewer'], isDraft: false, reviewRequest: undefined, viewerReview: undefined },
			],
			incomplete: false,
		});
	});

	test('does not report incomplete searches as an empty inbox', async () => {
		const result = await getParticipatingPullRequests({
			...client(new Map()),
			search: new class extends mock<ISearchClient>() {
				override async issuesAndPullRequests(query: string) {
					return { items: [], total_count: 0, incomplete_results: query.includes('reviewed-by:') };
				}
			},
		}, CancellationToken.None);
		assert.deepStrictEqual(result, { pullRequests: [], incomplete: true });
	});

	test('distinguishes direct requests, drafts, and the viewer latest submitted review', async () => {
		const pullRequest = item(1);
		const results = new Map<string, IssueSearchItem[]>([
			['is:pr is:open author:@me', []],
			['is:pr is:open involves:@me', []],
			['is:pr is:open reviewed-by:@me', [pullRequest]],
			['is:pr is:open review-requested:@me', [pullRequest]],
		]);
		const apiClient = client(results);
		const result = await getParticipatingPullRequests({
			...apiClient,
			pullRequests: new class extends mock<IPullRequestsClient>() {
				override async get() {
					return upcastPartial<Awaited<ReturnType<IPullRequestsClient['get']>>>({
						draft: true,
						requested_reviewers: [upcastPartial<Account>({ id: viewer.id, login: viewer.login })],
					});
				}
			},
			reviews: new class extends mock<IReviewsClient>() {
				override async list() {
					return [
						upcastPartial<Review>({ user: viewer, state: 'COMMENTED', submitted_at: '2026-01-01T00:00:00Z' }),
						upcastPartial<Review>({ user: viewer, state: 'APPROVED', submitted_at: '2026-01-02T00:00:00Z' }),
						upcastPartial<Review>({ user: viewer, state: 'PENDING' }),
					];
				}
			},
		}, CancellationToken.None);
		assert.deepStrictEqual(result.pullRequests[0], {
			...pullRequest,
			participation: ['reviewRequested', 'reviewer'],
			isDraft: true,
			reviewRequest: 'direct',
			viewerReview: 'APPROVED',
		});
	});
});
