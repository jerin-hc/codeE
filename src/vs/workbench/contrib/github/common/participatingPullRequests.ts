/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { IGitHubAccountClient } from '../../../../platform/github/common/account/account.js';
import { ReviewState } from '../../../../platform/github/common/core/reviews.js';
import { IssueSearchItem } from '../../../../platform/github/common/core/search.js';

export type PullRequestParticipation = 'author' | 'participant' | 'reviewer' | 'reviewRequested';

export interface ParticipatingPullRequest extends IssueSearchItem {
	readonly participation: readonly PullRequestParticipation[];
	readonly isDraft: boolean;
	readonly reviewRequest: 'direct' | 'team' | undefined;
	readonly viewerReview: Exclude<ReviewState, 'PENDING'> | undefined;
}

type ParticipationClient = Pick<IGitHubAccountClient, 'search' | 'users' | 'pullRequests' | 'reviews'>;

function repositoryRef(repositoryUrl: string): { owner: string; repo: string } {
	const path = new URL(repositoryUrl).pathname.split('/').filter(Boolean);
	const repositoryIndex = path.lastIndexOf('repos');
	return { owner: path[repositoryIndex + 1], repo: path[repositoryIndex + 2] };
}

export async function getParticipatingPullRequests(client: ParticipationClient, token: CancellationToken) {
	// Separate searches preserve role details on hosts without advanced search syntax.
	const searches = [
		{ qualifier: 'author', participation: 'author' },
		{ qualifier: 'involves', participation: 'participant' },
		{ qualifier: 'reviewed-by', participation: 'reviewer' },
		{ qualifier: 'review-requested', participation: 'reviewRequested' },
	] as const;
	const pages = await Promise.all(searches.map(searchDefinition =>
		client.search.issuesAndPullRequests(`is:pr is:open ${searchDefinition.qualifier}:@me`, token, {
			caller: 'githubPullRequestsView',
			query: { sort: 'updated', order: 'desc', per_page: 100 },
			maxPages: 10,
			pageLimitBehavior: 'returnPartial',
			noCache: true,
		})
	));

	const matches = new Map<number, { item: IssueSearchItem; participation: Set<PullRequestParticipation> }>();
	for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
		const page = pages[pageIndex];
		for (const item of page.items) {
			const previous = matches.get(item.id);
			const match = previous ?? { item, participation: new Set<PullRequestParticipation>() };
			match.participation.add(searches[pageIndex].participation);
			if (!previous || Date.parse(previous.item.updated_at) < Date.parse(item.updated_at)) {
				match.item = item;
			}
			matches.set(item.id, match);
		}
	}
	const participationOrder: readonly PullRequestParticipation[] = ['author', 'reviewRequested', 'reviewer'];
	const viewer = await client.users.getAuthenticated(token);
	const detailed = async (item: IssueSearchItem, participation: Set<PullRequestParticipation>): Promise<ParticipatingPullRequest> => {
		const repository = repositoryRef(item.repository_url);
		const [pullRequest, reviews] = await Promise.all([
			client.pullRequests.get(repository, item.number, token),
			client.reviews.list(repository, item.number, token, { query: { per_page: 100 }, maxPages: 10, pageLimitBehavior: 'returnPartial', noCache: true }),
		]);
		const directReviewRequested = pullRequest.requested_reviewers?.some(reviewer => reviewer.id === viewer.id) ?? false;
		const explicitParticipation = participationOrder.filter(value => participation.has(value));
		const viewerReview = reviews
			.filter(review => review.user?.id === viewer.id && review.state !== 'PENDING' && review.submitted_at)
			.sort((a, b) => Date.parse(b.submitted_at!) - Date.parse(a.submitted_at!))[0]?.state;
		return {
			...item,
			participation: explicitParticipation.length ? explicitParticipation : ['participant'],
			isDraft: pullRequest.draft ?? false,
			reviewRequest: participation.has('reviewRequested') ? directReviewRequested ? 'direct' : 'team' : undefined,
			viewerReview: viewerReview === 'PENDING' ? undefined : viewerReview,
		};
	};
	const matchesToLoad = [...matches.values()]
		.filter(({ item }) => item.state === 'open' && item.pull_request && !item.pull_request.merged_at);
	const pullRequests: ParticipatingPullRequest[] = [];
	for (let index = 0; index < matchesToLoad.length; index += 8) {
		pullRequests.push(...await Promise.all(matchesToLoad.slice(index, index + 8).map(({ item, participation }) => detailed(item, participation))));
	}
	return {
		pullRequests: pullRequests.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)),
		incomplete: pages.some(page => page.incomplete_results || page.total_count > page.items.length),
	};
}
