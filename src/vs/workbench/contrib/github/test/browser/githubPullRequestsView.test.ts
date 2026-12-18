/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import * as dom from '../../../../../base/browser/dom.js';
import { mainWindow } from '../../../../../base/browser/window.js';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { toDisposable } from '../../../../../base/common/lifecycle.js';
import { mock, upcastPartial } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IDefaultAccountService } from '../../../../../platform/defaultAccount/common/defaultAccount.js';
import { IGitHubAccountClient } from '../../../../../platform/github/common/account/account.js';
import { IPullRequestsClient } from '../../../../../platform/github/common/core/pullRequests.js';
import { IReviewsClient, Review } from '../../../../../platform/github/common/core/reviews.js';
import { ISearchClient } from '../../../../../platform/github/common/core/search.js';
import { IUsersClient, User } from '../../../../../platform/github/common/core/users.js';
import { GitHubRequestError } from '../../../../../platform/github/common/githubTypes.js';
import { IViewDescriptorService, ViewContainerLocation } from '../../../../common/views.js';
import { IWorkbenchGitHubService } from '../../../../services/github/common/githubService.js';
import { workbenchInstantiationService } from '../../../../test/browser/workbenchTestServices.js';
import { GitHubPullRequestsView } from '../../browser/githubPullRequestsView.js';

class TestPullRequestsView extends GitHubPullRequestsView {
	lastRefresh?: Promise<void>;

	override refresh(signIn = false): Promise<void> {
		return this.lastRefresh = super.refresh(signIn);
	}

	override renderBody(container: HTMLElement): void {
		super.renderBody(container);
		this.layoutBody(240, 320);
	}
}

suite('GitHub pull requests view', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();

	async function openPane() {
		const services = workbenchInstantiationService(undefined, store);
		const changed = store.add(new Emitter<void>());
		let signedIn = true;
		let searches = 0;
		const viewer = upcastPartial<User>({ id: 7, login: 'viewer' });
		let review: Review | undefined;
		const url = 'https://github.com/org/project/pull/42';
		const client = new class extends mock<IGitHubAccountClient>() {
			override readonly onDidInvalidate = Event.None;
			override readonly users = new class extends mock<IUsersClient>() {
				override async getAuthenticated() {
					return viewer;
				}
			};
			override readonly pullRequests = new class extends mock<IPullRequestsClient>() {
				override async get() {
					return upcastPartial<Awaited<ReturnType<IPullRequestsClient['get']>>>({ draft: false, requested_reviewers: [] });
				}
			};
			override readonly reviews = new class extends mock<IReviewsClient>() {
				override async list() {
					return review ? [review] : [];
				}
			};
			override readonly search = new class extends mock<ISearchClient>() {
				override async issuesAndPullRequests(query: string) {
					searches++;
					if (review && !query.includes('reviewed-by:')) {
						return { total_count: 0, incomplete_results: false, items: [] };
					}
					return {
						total_count: 1, incomplete_results: false,
						items: [{
							id: 42, node_id: 'node', number: 42, title: 'Private change', state: 'open',
							updated_at: '2026-01-01T00:00:00Z', html_url: url, user: null, score: 1,
							repository_url: 'https://api.github.com/repos/org/project',
							pull_request: { url: null, html_url: url },
						}],
					};
				}
			};
			override dispose(): void { }
		};
		services.stub(IViewDescriptorService, { getViewLocationById: () => ViewContainerLocation.AuxiliaryBar, onDidChangeLocation: Event.None });
		services.stub(IDefaultAccountService, {});
		services.stub(IWorkbenchGitHubService, {
			onDidChangeDefaultClient: changed.event,
			async acquireDefaultAccountApiClient() {
				if (!signedIn) {
					throw new GitHubRequestError('Signed out', 'authentication');
				}
				return client;
			},
		});
		const host = dom.append(mainWindow.document.body, dom.$('.monaco-workbench'));
		host.style.width = '320px';
		host.style.height = '240px';
		store.add(toDisposable(() => host.remove()));
		const pane = store.add(services.createInstance(TestPullRequestsView, { id: 'testPullRequests', title: 'GitHub' }));
		pane.renderBody(host);
		assert.strictEqual(pane.lastRefresh, undefined);
		pane.setVisible(true);
		await pane.lastRefresh;
		return {
			host, pane,
			signOut: () => {
				signedIn = false;
				changed.fire();
			},
			getSearches: () => searches,
			submitReview: (state: Review['state']) => {
				review = upcastPartial<Review>({ user: viewer, state, submitted_at: '2026-01-02T00:00:00Z' });
				return pane.refresh();
			},
		};
	}

	test('updates the card accent for authors, reviews and approvals and suppresses bloom in high contrast', async () => {
		const { host, submitReview } = await openPane();
		host.style.setProperty('--vscode-strokeThickness', '1px');
		host.style.setProperty('--vscode-githubPullRequests-authoredBorder', 'lime');
		host.style.setProperty('--vscode-githubPullRequests-reviewedBorder', 'orange');
		host.style.setProperty('--vscode-githubPullRequests-approvedBorder', 'yellow');
		const accent = () => {
			const style = mainWindow.getComputedStyle(host.querySelector('.github-pull-request-card')!);
			return [style.borderTopColor, style.boxShadow !== 'none'];
		};
		const authored = accent();
		await submitReview('COMMENTED');
		const reviewed = accent();
		await submitReview('APPROVED');
		const approved = accent();
		host.classList.add('hc-black');
		assert.deepStrictEqual([authored, reviewed, approved, accent()], [
			['rgb(0, 255, 0)', true], ['rgb(255, 165, 0)', true], ['rgb(255, 255, 0)', true], ['rgb(255, 255, 0)', false],
		]);
	});

	test('renders an unclipped title when visible and removes private results on sign-out', async () => {
		const { host, pane, signOut } = await openPane();
		const before = pane.getAccessibleContent();
		const label = host.querySelector('.github-pull-request-card .monaco-icon-label')!;
		const title = label.querySelector('.label-name')!;
		const bounds = label.getBoundingClientRect();
		const text = title.getBoundingClientRect();
		assert.ok(text.width > 0 && text.height > 0 && text.top >= bounds.top && text.bottom <= bounds.bottom,
			`PR title spans ${text.top}-${text.bottom}, label spans ${bounds.top}-${bounds.bottom}`);
		signOut();
		const during = pane.getAccessibleContent();
		await pane.lastRefresh;
		assert.deepStrictEqual({ before, during, after: pane.getAccessibleContent() }, {
			before: 'org/project: 1 pull request\n  #42 Private change: Authored by you · Review requested · Reviewed by you · Team review requested (under org/project)',
			during: 'Loading pull requests...',
			after: 'Sign in to GitHub with Repository Access',
		});
	});

	test('keeps loaded results when switching tabs and reloads on refresh', async () => {
		const { pane, getSearches } = await openPane();
		const initialSearches = getSearches();
		pane.setVisible(false);
		pane.setVisible(true);
		await pane.lastRefresh;
		const searchesAfterTabSwitch = getSearches();
		await pane.refresh();
		assert.deepStrictEqual([searchesAfterTabSwitch, getSearches()], [initialSearches, initialSearches * 2]);
	});
});
