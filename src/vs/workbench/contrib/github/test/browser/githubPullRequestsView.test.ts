/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import * as dom from '../../../../../base/browser/dom.js';
import { mainWindow } from '../../../../../base/browser/window.js';
import { DeferredPromise, timeout } from '../../../../../base/common/async.js';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { toDisposable } from '../../../../../base/common/lifecycle.js';
import { URI } from '../../../../../base/common/uri.js';
import { mock, upcastPartial } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
import { ContextKeyService } from '../../../../../platform/contextkey/browser/contextKeyService.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { IDefaultAccountService } from '../../../../../platform/defaultAccount/common/defaultAccount.js';
import { IGitHubAccountClient } from '../../../../../platform/github/common/account/account.js';
import { IPullRequestsClient } from '../../../../../platform/github/common/core/pullRequests.js';
import { IReviewsClient, Review } from '../../../../../platform/github/common/core/reviews.js';
import { ISearchClient } from '../../../../../platform/github/common/core/search.js';
import { IUsersClient, User } from '../../../../../platform/github/common/core/users.js';
import { GitHubRequestError } from '../../../../../platform/github/common/githubTypes.js';
import { INotificationService } from '../../../../../platform/notification/common/notification.js';
import { IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { TestInstantiationService } from '../../../../../platform/instantiation/test/common/instantiationServiceMock.js';
import { IViewDescriptorService, ViewContainerLocation } from '../../../../common/views.js';
import { IWorkbenchGitHubService } from '../../../../services/github/common/githubService.js';
import { workbenchInstantiationService } from '../../../../test/browser/workbenchTestServices.js';
import { ChatAttachmentModel } from '../../../chat/browser/attachments/chatAttachmentModel.js';
import { IChatWidget, IChatWidgetService } from '../../../chat/browser/chat.js';
import { ChatInputPart } from '../../../chat/browser/widget/input/chatInputPart.js';
import { ChatContextKeys } from '../../../chat/common/actions/chatContextKeys.js';
import { IChatRequestVariableEntry } from '../../../chat/common/attachments/chatVariableEntries.js';
import { ChatModeKind } from '../../../chat/common/constants.js';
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

	async function openPane(setup?: (services: TestInstantiationService) => void) {
		const configuration = new TestConfigurationService({ chat: { agent: { enabled: true } } });
		const services = workbenchInstantiationService({ configurationService: () => configuration, contextKeyService: () => store.add(new ContextKeyService(configuration)) }, store);
		const opened: Parameters<IOpenerService['open']>[] = [];
		services.stub(IOpenerService, { open: async (...args) => { opened.push(args); return true; } });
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
		setup?.(services);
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
			host, pane, services, opened,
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

	test('opens a pull request only from its browser action', async () => {
		const { host, opened } = await openPane();
		const card = host.querySelector<HTMLElement>('.github-pull-request-card')!;
		card.click();
		card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		await timeout(0);
		const before = opened.length;
		const action = card.querySelector<HTMLElement>('.codicon-globe')!;
		action.click();
		await timeout(0);
		assert.deepStrictEqual([before, action.getAttribute('aria-label'), action.tabIndex, opened.map(([uri]) => uri.toString())], [
			0, 'Open #42 Private change in Browser', 0, ['https://github.com/org/project/pull/42'],
		]);
	});

	test('attaches the pull request to agent chat and respects AI visibility', async () => {
		const { host, services } = await openPane();
		const enabled = ChatContextKeys.enabled.bindTo(services.get(IContextKeyService));
		const agentContainer = host.querySelector<HTMLElement>('.github-pull-request-card .github-pull-request-agent')!;
		const before = agentContainer.hidden;
		enabled.set(true);
		assert.strictEqual(agentContainer.hidden, false, 'Add to Agent should become visible');
		const attachments: IChatRequestVariableEntry[] = [];
		let focused = false;
		const widget = new class extends mock<IChatWidget>() {
			override readonly input = new class extends mock<ChatInputPart>() {
				override get currentModeKind() { return ChatModeKind.Agent; }
			}();
			override readonly attachmentModel = new class extends mock<ChatAttachmentModel>() {
				override addContext(...entries: IChatRequestVariableEntry[]) { attachments.push(...entries); }
			}();
			override focusInput() { focused = true; }
		}();
		services.stub(IChatWidgetService, 'revealChatView', async () => widget);
		const button = agentContainer.querySelector<HTMLElement>('[role="button"]')!;
		assert.strictEqual(button.tabIndex, 0);
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
		await timeout(0);
		enabled.set(false);
		assert.deepStrictEqual({ before, hidden: agentContainer.hidden, focused, attachments: attachments.map(({ kind, id, name, value }) => ({ kind, id, name, value })) }, {
			before: true, hidden: true, focused: true,
			attachments: [{ kind: 'generic', id: 'github:https://github.com/org/project/pull/42', name: '#42 Private change', value: '#42 Private change\n\nhttps://github.com/org/project/pull/42' }],
		});
	});

	test('does not attach a stale pull request after sign-out', async () => {
		const { host, services, pane, signOut } = await openPane();
		ChatContextKeys.enabled.bindTo(services.get(IContextKeyService)).set(true);
		const pending = new DeferredPromise<IChatWidget | undefined>();
		services.stub(IChatWidgetService, 'revealChatView', () => pending.p);
		host.querySelector<HTMLElement>('.github-pull-request-card .github-pull-request-agent [role="button"]')!.click();
		signOut();
		await pane.lastRefresh;
		let attached = false;
		await pending.complete(upcastPartial<IChatWidget>({ attachmentModel: upcastPartial<ChatAttachmentModel>({ addContext: () => { attached = true; } }) }));
		await timeout(0);
		assert.strictEqual(attached, false);
	});

	test('switches to agent mode before attaching and reports an unavailable mode', async () => {
		let mode = ChatModeKind.Ask;
		let canSwitch = true;
		const attachments: IChatRequestVariableEntry[] = [];
		const errors: string[] = [];
		const sessionResource = URI.parse('test:session');
		const widget = new class extends mock<IChatWidget>() {
			override readonly supportsChangingModes = true;
			override readonly viewModel = upcastPartial<NonNullable<IChatWidget['viewModel']>>({ sessionResource });
			override readonly input = upcastPartial<ChatInputPart>({
				get currentModeKind() { return mode; },
				currentChatModesObs: upcastPartial<ChatInputPart['currentChatModesObs']>({ get: () => upcastPartial<ReturnType<ChatInputPart['currentChatModesObs']['get']>>({ findModeById: () => canSwitch ? upcastPartial<ReturnType<ReturnType<ChatInputPart['currentChatModesObs']['get']>['findModeById']>>({}) : undefined }) }),
			});
			override readonly attachmentModel = upcastPartial<ChatAttachmentModel>({ addContext: (...entries) => { attachments.push(...entries); } });
			override focusInput() { }
		}();
		const { host, services } = await openPane(services => {
			services.stub(IChatWidgetService, 'revealChatView', async () => widget);
			services.stub(ICommandService, { executeCommand: async () => { mode = ChatModeKind.Agent; } });
			services.stub(INotificationService, { error: (message: string) => { errors.push(message); } });
		});
		ChatContextKeys.enabled.bindTo(services.get(IContextKeyService)).set(true);
		const button = host.querySelector<HTMLElement>('.github-pull-request-card .github-pull-request-agent [role="button"]')!;
		button.click();
		await timeout(0);
		mode = ChatModeKind.Ask;
		canSwitch = false;
		button.click();
		await timeout(0);
		assert.deepStrictEqual([attachments.length, errors], [1, ['Could not add #42 Private change to Agent. Agent mode is unavailable in this chat.']]);
	});
});
