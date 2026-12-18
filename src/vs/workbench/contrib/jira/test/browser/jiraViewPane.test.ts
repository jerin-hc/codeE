/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import * as dom from '../../../../../base/browser/dom.js';
import { mainWindow } from '../../../../../base/browser/window.js';
import { DeferredPromise, timeout } from '../../../../../base/common/async.js';
import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { Event } from '../../../../../base/common/event.js';
import { toDisposable } from '../../../../../base/common/lifecycle.js';
import { mock } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { ContextKeyService } from '../../../../../platform/contextkey/browser/contextKeyService.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { IJiraService, JiraError } from '../../../../../platform/jira/common/jira.js';
import { JiraIssueType, JiraSearchRequest } from '../../../../../platform/jira/common/jiraModels.js';
import { INotificationService, IPromptChoice, NoOpNotification } from '../../../../../platform/notification/common/notification.js';
import { IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { IQuickInputService } from '../../../../../platform/quickinput/common/quickInput.js';
import { asCssVariableName } from '../../../../../platform/theme/common/colorUtils.js';
import { ColorScheme, isHighContrast } from '../../../../../platform/theme/common/theme.js';
import { IViewDescriptorService, ViewContainerLocation } from '../../../../common/views.js';
import { IPreferencesService } from '../../../../services/preferences/common/preferences.js';
import { ColorThemeData } from '../../../../services/themes/common/colorThemeData.js';
import { workbenchInstantiationService } from '../../../../test/browser/workbenchTestServices.js';
import { ChatAttachmentModel } from '../../../chat/browser/attachments/chatAttachmentModel.js';
import { IChatWidget, IChatWidgetService } from '../../../chat/browser/chat.js';
import { ChatInputPart } from '../../../chat/browser/widget/input/chatInputPart.js';
import { ChatContextKeys } from '../../../chat/common/actions/chatContextKeys.js';
import { IChatRequestVariableEntry } from '../../../chat/common/attachments/chatVariableEntries.js';
import { ChatModeKind } from '../../../chat/common/constants.js';
import { JiraViewPane } from '../../browser/jiraViewPane.js';

class TestJiraViewPane extends JiraViewPane {
	lastRefresh?: Promise<void>;

	override refresh(): Promise<void> {
		return this.lastRefresh = super.refresh();
	}

	override renderBody(container: HTMLElement): void {
		super.renderBody(container);
	}
}

suite('JiraViewPane', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();

	function createPane(getIssues: IJiraService['getIssues'], query?: string, getDevelopmentStatus: IJiraService['getDevelopmentStatus'] = async () => new Map(), getComments: IJiraService['getComments'] = async () => [], addComment?: IJiraService['addComment'], options?: {
		validateConnection?: IJiraService['validateConnection'];
		setCredentials?: IJiraService['setCredentials'];
		prompt?: INotificationService['prompt'];
	}) {
		const configuration = new TestConfigurationService({
			jira: { deployment: 'dataCenter', baseUrl: 'https://jira.example.org/team/', pageSize: 50, requestTimeoutMs: 1000 },
			chat: { agent: { enabled: true } },
		});
		const services = workbenchInstantiationService({ configurationService: () => configuration, contextKeyService: () => store.add(new ContextKeyService(configuration)) }, store);
		const opened: Parameters<IOpenerService['open']>[] = [];
		services.stub(IOpenerService, { open: async (...args) => { opened.push(args); return true; } });
		services.stub(IViewDescriptorService, { getViewLocationById: () => ViewContainerLocation.AuxiliaryBar, onDidChangeLocation: Event.None });
		services.stub(IPreferencesService, {});
		services.stub(IQuickInputService, { input: async () => query });
		services.stub(IJiraService, {
			getIssues, getDevelopmentStatus, getComments, addComment,
			validateConnection: options?.validateConnection ?? (async () => ({ id: 'account', displayName: 'Account' })),
			setCredentials: options?.setCredentials,
			getIssue: async key => ({ id: key, key, description: 'Issue description' }),
		});
		if (options?.prompt) {
			services.stub(INotificationService, { prompt: options.prompt });
		}
		const host = dom.append(mainWindow.document.body, dom.$('.monaco-workbench'));
		store.add(toDisposable(() => host.remove()));
		host.style.height = '440px';
		host.style.width = '280px';
		const pane = store.add(services.createInstance(TestJiraViewPane, { id: 'testJira', title: 'Jira' }));
		pane.renderBody(host);
		pane.setVisible(true);
		return { pane, host, opened, services };
	}

	async function openPane(...args: Parameters<typeof createPane>) {
		const result = createPane(...args);
		await result.pane.lastRefresh;
		return result;
	}

	test('verifies empty searches but not populated results', async () => {
		let checks = 0;
		const { pane } = await openPane(async ({ jql }) => ({
			issues: jql.startsWith('assignee') ? [] : [{ id: '1', key: 'DEMO-1' }],
		}), 'project = DEMO', undefined, undefined, undefined, {
			validateConnection: async () => { checks++; return { id: 'account', displayName: 'Account' }; },
		});
		assert.deepStrictEqual([checks, pane.getAccessibleContent()], [1, 'My active issues: No issues found.']);
		await pane.search();
		assert.deepStrictEqual([checks, pane.getAccessibleContent().includes('DEMO-1')], [1, true]);
	});

	test('keeps loaded results when switching tabs and reloads on refresh', async () => {
		let requests = 0;
		const { pane } = await openPane(async () => {
			requests++;
			return { issues: [{ id: '1', key: 'DEMO-1' }] };
		});
		const initialRequests = requests;
		pane.setVisible(false);
		pane.setVisible(true);
		await pane.lastRefresh;
		const requestsAfterTabSwitch = requests;
		await pane.refresh();
		assert.deepStrictEqual([requestsAfterTabSwitch, requests], [initialRequests, initialRequests * 2]);
	});

	test('warns once for rejected credentials and allows reconnecting after an empty search', async () => {
		let valid = false;
		const notifications: IPromptChoice[][] = [];
		const { pane } = await openPane(async () => ({ issues: [] }), 'replacement-token', undefined, undefined, undefined, {
			validateConnection: async () => {
				if (!valid) {
					throw new JiraError('authentication', 401);
				}
				return { id: 'account', displayName: 'Account' };
			},
			setCredentials: async (_site, input) => { assert.strictEqual(input, 'replacement-token'); valid = true; },
			prompt: (_severity, _message, choices) => { notifications.push(choices); return new NoOpNotification(); },
		});
		await pane.refresh();
		assert.deepStrictEqual([notifications.length, pane.getAccessibleContent()], [1, new JiraError('authentication').message]);
		assert.strictEqual(notifications[0][0].label, 'Reconnect to Jira');
		await notifications[0][0].run();
		assert.strictEqual(pane.getAccessibleContent(), 'My active issues: No issues found.');
		valid = false;
		await pane.refresh();
		assert.strictEqual(notifications.length, 2);
	});

	test('warns on a rejected search without validating an empty result', async () => {
		let checks = 0;
		let warnings = 0;
		const { pane } = await openPane(async () => { throw new JiraError('authentication', 401); }, undefined, undefined, undefined, undefined, {
			validateConnection: async () => { checks++; return { id: 'account', displayName: 'Account' }; },
			prompt: () => { warnings++; return new NoOpNotification(); },
		});
		assert.deepStrictEqual([checks, warnings, pane.getAccessibleContent()], [0, 1, new JiraError('authentication').message]);
	});

	test('waits for the last empty custom search page before checking credentials', async () => {
		let checks = 0;
		const { pane, host } = await openPane(async ({ jql, continuation }) => ({
			issues: jql.startsWith('assignee') ? [{ id: '1', key: 'DEMO-1' }] : [],
			continuation: !jql.startsWith('assignee') && !continuation ? 'next' : undefined,
		}), 'project = DEMO', undefined, undefined, undefined, {
			validateConnection: async () => { checks++; return { id: 'account', displayName: 'Account' }; },
		});
		await pane.search();
		assert.deepStrictEqual([checks, pane.getAccessibleContent()], [0, 'project = DEMO (0)']);
		host.querySelector<HTMLElement>('.jira-action .monaco-button')!.click();
		await timeout(0);
		assert.deepStrictEqual([checks, pane.getAccessibleContent()], [1, 'project = DEMO: No issues found.']);
	});

	test('reports connection-check failures rather than showing empty results', async () => {
		let warnings = 0;
		const { pane } = await openPane(async () => ({ issues: [] }), undefined, undefined, undefined, undefined, {
			validateConnection: async () => { throw new JiraError('network'); },
			prompt: () => { warnings++; return new NoOpNotification(); },
		});
		assert.deepStrictEqual([warnings, pane.getAccessibleContent()], [0, new JiraError('network').message]);
	});

	test('ignores a cancelled validation after a new search', async () => {
		const started = new DeferredPromise<void>();
		const validation = new DeferredPromise<void>();
		const { pane } = createPane(async ({ jql }) => ({
			issues: jql.startsWith('assignee') ? [] : [{ id: '1', key: 'DEMO-1' }],
		}), 'project = DEMO', undefined, undefined, undefined, {
			validateConnection: async () => { await started.complete(); await validation.p; throw new JiraError('authentication', 401); },
		});
		const initialRefresh = pane.lastRefresh;
		await started.p;
		await pane.search();
		await validation.complete();
		await initialRefresh;
		assert.ok(pane.getAccessibleContent().includes('DEMO-1'));
	});

	test('loads assigned cards across pages and leaves custom searches paged', async () => {
		const requests: JiraSearchRequest[] = [];
		const customQuery = 'project = DEMO ORDER BY priority';
		const { pane, host } = await openPane(async request => {
			requests.push(request);
			const statuses = request.continuation ? ['Paused', 'In-Review'] : ['Blocked', 'ToDo', 'In Progress'];
			return {
				issues: statuses.map(name => ({ id: name, key: name, status: { id: name, name }, created: 1700000000000 })),
				continuation: request.continuation ? undefined : 'next',
			};
		}, customQuery);
		const cards = () => Array.from(host.querySelectorAll('.jira-issue-card .label-name'), name => name.textContent);
		assert.deepStrictEqual(cards(), ['Blocked', 'ToDo', 'In Progress', 'Paused', 'In-Review']);
		assert.match(pane.getAccessibleContent(), /Paused, Paused .*Created/);
		assert.match(requests[0].jql, /assignee = currentUser\(\).*ORDER BY created DESC/);
		assert.deepStrictEqual(requests.map(request => request.continuation), [undefined, 'next']);

		await pane.search();
		assert.deepStrictEqual({ query: requests.at(-1)?.jql, pages: requests.length, cards: cards() }, {
			query: customQuery, pages: 3, cards: ['Blocked', 'ToDo', 'In Progress'],
		});
	});

	test('groups assigned subtasks under shared story and epic context without counting the parents', async () => {
		const issue = (key: string, type: string, parentKey?: string) => ({ id: key, key, parentKey, issueType: { id: type, name: type } });
		const first = issue('DEMO-3', 'Sub-task', 'DEMO-2');
		const second = issue('DEMO-4', 'Sub-task', 'DEMO-2');
		const requests: string[] = [];
		const { pane, host } = await openPane(async ({ jql, continuation }) => {
			requests.push(jql);
			if (jql.startsWith('assignee')) {
				return continuation ? { issues: [second] } : { issues: [first], continuation: 'next' };
			}
			switch (jql) {
				case 'key in (DEMO-2)': return { issues: [issue('DEMO-2', 'Story', 'DEMO-1')] };
				case 'key in (DEMO-1)': return { issues: [issue('DEMO-1', 'Epic')] };
				case 'project = DEMO': return { issues: [first] };
				default: return assert.fail(`Unexpected query: ${jql}`);
			}
		}, 'project = DEMO');
		const rows = () => Array.from(host.querySelectorAll('[role="treeitem"]'), row => [
			row.querySelector('.label-name')?.textContent, row.getAttribute('aria-level'),
		]);
		assert.deepStrictEqual({
			rows: rows(), parentQueries: requests.slice(2), content: pane.getAccessibleContent().split('\n'),
		}, {
			rows: [['DEMO-1', '1'], ['DEMO-2', '2'], ['DEMO-3', '3'], ['DEMO-4', '3']],
			parentQueries: ['key in (DEMO-2)', 'key in (DEMO-1)'],
			content: ['My active issues (2)', 'DEMO-1, Epic, Parent context', '  DEMO-2, Story, Parent context (under DEMO-1)',
				'    DEMO-3, Sub-task, Development: Unavailable (under DEMO-2)', '    DEMO-4, Sub-task, Development: Unavailable (under DEMO-2)'],
		});
		host.querySelector<HTMLElement>('.monaco-tl-twistie')!.click();
		assert.deepStrictEqual(rows(), [['DEMO-1', '1']]);
		await pane.search();
		assert.deepStrictEqual({ rows: rows(), queries: requests.slice(4) }, { rows: [['DEMO-3', '1']], queries: ['project = DEMO'] });
	});

	test('uses an assigned parent from a later page and keeps work whose epic is not visible', async () => {
		const { pane } = await openPane(async ({ jql, continuation }) => {
			if (jql.startsWith('assignee')) {
				return continuation ? { issues: [{ key: 'DEMO-2', id: '2', parentKey: 'DEMO-1' }] } :
					{ issues: [{ key: 'DEMO-3', id: '3', parentKey: 'DEMO-2' }], continuation: 'next' };
			}
			assert.strictEqual(jql, 'key in (DEMO-1)');
			return { issues: [] };
		});
		assert.deepStrictEqual(pane.getAccessibleContent().split('\n'), [
			'My active issues (2). Some parent issues are unavailable.',
			'DEMO-2, Development: Unavailable', '  DEMO-3, Development: Unavailable (under DEMO-2)',
		]);
	});

	test('opens the current card in Jira from the globe without opening in-pane details', async () => {
		const { pane, host, opened } = await openPane(async ({ jql }) => ({
			issues: jql.startsWith('assignee') ? [{ key: 'DEMO-2', id: '2', parentKey: 'DEMO-1' }]
				: jql.startsWith('key in') ? [{ key: 'DEMO-1', id: '1' }] : [{ key: 'OTHER-3', id: '3' }],
		}), 'project = OTHER');
		const globes = () => host.querySelectorAll<HTMLElement>('.jira-issue-card .codicon-globe');
		pane.focus();
		for (const type of ['keydown', 'keyup']) {
			dom.getActiveElement()!.dispatchEvent(new KeyboardEvent(type, { key: 'Tab', keyCode: 9, bubbles: true, cancelable: true }));
		}
		assert.strictEqual(dom.getActiveElement(), globes()[0]);
		for (const type of ['keydown', 'keyup']) {
			dom.getActiveElement()!.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
		}
		globes()[1].click();
		await pane.search();
		globes()[0].click();
		await timeout(0);
		assert.deepStrictEqual({
			opened, actionName: globes()[0].getAttribute('aria-label'), detailsHidden: host.querySelector<HTMLElement>('.jira-details')!.hidden,
		}, {
			opened: ['DEMO-1', 'DEMO-2', 'OTHER-3'].map(key => [`https://jira.example.org/team/browse/${key}`, { openExternal: true, fromUserGesture: true }]),
			actionName: 'Open OTHER-3 in Browser', detailsHidden: true,
		});
	});

	test('places issue type icons before card titles and keeps custom type names accessible', async () => {
		const types = [
			['Epic', 'zap'], ['Story', 'bookmark'], ['Task', 'check'], ['Sub-task', 'list-tree'], [' BUG ', 'bug'],
			['Improvement', 'arrow-up'], ['New Feature', 'lightbulb'], ['Design step', 'list-tree'], ['Request', 'issues'], [undefined, 'issues'],
		] as const;
		const { host, pane } = createPane(async request => ({
			issues: types.map(([name], i) => ({
				id: String(i), key: `DEMO-${i + 1}`, summary: 'Example', status: { id: '1', name: 'To Do', category: 'new' },
				issueType: name && request.fields?.includes('issueType') ? { id: String(i), name, subtask: name === 'Design step' } : undefined,
			})),
		}));
		host.style.height = '1000px';
		await pane.lastRefresh;
		host.style.setProperty('--vscode-fontSize-label1', '12px');
		host.style.setProperty('--vscode-codiconFontSize', '16px');
		const cards = Array.from(host.querySelectorAll('.jira-issue-card'), card => {
			const icon = card.querySelector('.monaco-icon-label-iconpath')!;
			const title = card.querySelector('.monaco-icon-name-container')!;
			const bounds = title.getBoundingClientRect();
			const glyph = icon.getBoundingClientRect();
			return {
				icon: Array.from(icon.classList).find(name => name.startsWith('codicon-')),
				beforeTitle: glyph.right <= bounds.left && glyph.top < bounds.bottom && glyph.bottom > bounds.top,
				fontSize: mainWindow.getComputedStyle(title).fontSize,
			};
		});
		assert.deepStrictEqual(cards, types.map(([, icon]) => ({ icon: `codicon-${icon}`, beforeTitle: true, fontSize: '12px' })));
		assert.match(pane.getAccessibleContent(), /DEMO-8: Example, Design step, To Do/);
	});

	test('shows linked development separately from workflow status on cards and in accessible content', async () => {
		const none = { branchCreated: false, hasCommit: false, hasPullRequest: false, hasOpenPullRequest: false, hasMergedPullRequest: false };
		const facts = [
			{ ...none, branchCreated: true }, { ...none, branchCreated: true, hasCommit: true },
			{ ...none, hasPullRequest: true, hasMergedPullRequest: true, hasOpenPullRequest: true },
			{ ...none, hasPullRequest: true, hasMergedPullRequest: true }, { ...none, hasPullRequest: true },
			none, { ...none, branchCreated: undefined }, { hasCommit: true },
		];
		const issues = facts.map((_, i) => ({ id: String(i), key: `DEMO-${i + 1}`, status: { id: '1', name: 'In Review' } }));
		const batches: (readonly string[])[] = [];
		const { pane, host } = await openPane(async () => ({ issues }), undefined, async keys => {
			batches.push(keys);
			return new Map(keys.map((key, index) => [key, facts[index]]));
		});
		const expected = ['Branch created', 'Commit linked', 'PR open', 'PR merged', 'PR created', 'No linked development activity', 'Unavailable', 'Commit linked'];
		const visible = Array.from(host.querySelectorAll('.jira-issue-card .label-description'), node => node.textContent);
		assert.ok(visible.length);
		assert.deepStrictEqual({
			batches, accessible: pane.getAccessibleContent().split('\n').slice(1), visible,
		}, {
			batches: [issues.map(issue => issue.key)],
			accessible: issues.map((issue, i) => `${issue.key}, In Review, Development: ${expected[i]}`),
			visible: expected.slice(0, visible.length).map(status => `Development: ${status}`),
		});
	});

	test('keeps cards readable during lookup and discards late results after a new search', async () => {
		const started = new DeferredPromise<CancellationToken | undefined>();
		const finish = new DeferredPromise<void>();
		const { pane } = createPane(async ({ jql }) => ({
			issues: [{ id: '1', key: 'DEMO-1', summary: jql === 'project = DEMO' ? 'New result' : 'Old result', status: { id: '1', name: 'To Do' } }],
		}), 'project = DEMO', async (_, token) => {
			if (!started.isSettled) {
				await started.complete(token);
				await finish.p;
				return new Map([['DEMO-1', { hasOpenPullRequest: true }]]);
			}
			return new Map([['DEMO-1', { hasCommit: true }]]);
		});
		const initialRefresh = pane.lastRefresh;
		const token = await started.p;
		assert.match(pane.getAccessibleContent(), /Old result, To Do, Development: Loading/);
		await pane.search();
		await finish.complete();
		await initialRefresh;
		assert.deepStrictEqual([token?.isCancellationRequested, pane.getAccessibleContent().split('\n')[1]], [
			true, 'DEMO-1: New result, To Do, Development: Commit linked',
		]);
	});

	test('keeps issue details available while loading and ignores their result after navigating back', async () => {
		const listStarted = new DeferredPromise<void>();
		const detailsStarted = new DeferredPromise<CancellationToken | undefined>();
		const finish = new DeferredPromise<void>();
		const issues = ['DEMO-1', 'DEMO-2'].map(key => ({ key, id: key, status: { id: '1', name: 'To Do' } }));
		const { pane, host } = createPane(async () => ({ issues }), undefined, async (keys, token) => {
			if (!listStarted.isSettled) {
				await listStarted.complete();
				await finish.p;
			} else if (keys.length === 1) {
				await detailsStarted.complete(token);
				await finish.p;
			}
			return new Map(keys.map(key => [key, { hasOpenPullRequest: true, hasMergedPullRequest: true }]));
		}, async key => {
			if (key === 'DEMO-1') {
				await finish.p;
				return [{ body: 'Late comment' }];
			}
			return [{ author: 'Alex', body: 'Reviewed\n<em>as text</em>' }];
		});
		await listStarted.p;
		const open = (index: number) => host.querySelectorAll('.monaco-list-row')[index].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		open(0);
		const firstDetailToken = await detailsStarted.p;
		assert.match(pane.getAccessibleContent(), /DEMO-1[\s\S]*Development: Loading[\s\S]*Issue description[\s\S]*Loading comments/);
		const back = host.querySelector<HTMLElement>('.jira-back .codicon-arrow-left')!;
		back.focus();
		assert.deepStrictEqual([back.getAttribute('aria-label'), back.tabIndex, dom.isActiveElement(back)], ['Back to Results', 0, true]);
		back.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', keyCode: 9, shiftKey: true, bubbles: true }));
		for (const type of ['keydown', 'keyup']) {
			back.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
		}
		await timeout(0);
		assert.ok(dom.isAncestorOfActiveElement(host.querySelector<HTMLElement>('.jira-list')!), `Focus after Back: ${dom.getActiveElement()?.className}`);
		open(1);
		await finish.complete();
		await pane.lastRefresh;
		await timeout(0);
		assert.ok(firstDetailToken?.isCancellationRequested);
		assert.match(pane.getAccessibleContent(), /^DEMO-2\n[\s\S]*Development: PR open[\s\S]*Also confirmed: PR merged[\s\S]*Issue description\s+Comments\s+Alex\nReviewed\n<em>as text<\/em>\s+Add a comment/);
	});

	test('distinguishes no comments from a failed lookup without losing issue details', async () => {
		const requests: string[] = [];
		const { host } = await openPane(async () => ({ issues: ['DEMO-1', 'DEMO-2'].map(key => ({ key, id: key })) }), undefined, undefined, async key => {
			requests.push(key);
			if (key === 'DEMO-2') {
				throw new JiraError('permission');
			}
			return [];
		});
		assert.deepStrictEqual(requests, []);
		for (const [index, expected] of ['No comments.', 'Could not load comments.'].entries()) {
			host.querySelectorAll('.monaco-list-row')[index].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
			await timeout(0);
			const details = host.querySelector<HTMLElement>('.jira-details')!;
			assert.ok(details.innerText.includes('Issue description') && details.innerText.includes(expected));
			host.querySelector<HTMLElement>('.jira-back .codicon-arrow-left')!.click();
			await timeout(0);
		}
		assert.deepStrictEqual(requests, ['DEMO-1', 'DEMO-2']);
	});

	test('offers Add to Agent only for subtasks, tasks and bugs when chat is enabled', async () => {
		const { host, services } = await openPane(async () => ({ issues: [{ key: 'DEMO-1', id: '1' }] }));
		const chatEnabled = ChatContextKeys.enabled.bindTo(services.get(IContextKeyService));
		let issueType: JiraIssueType | undefined;
		services.stub(IJiraService, 'getIssue', async (key: string) => ({ id: key, key, issueType }));
		const visibleButton = () => Array.from(host.querySelectorAll<HTMLElement>('.jira-details [role="button"]')).find(el => el.textContent === 'Add to Agent' && el.getClientRects().length);
		const visibility = [];
		for (const name of ['Task', 'Bug', 'Sub-task', 'Custom child', 'Story', 'Epic', undefined]) {
			issueType = name ? { id: 'type', name, subtask: name === 'Custom child' || undefined } : undefined;
			await openCommentComposer(host);
			const before = !!visibleButton();
			chatEnabled.set(true);
			visibility.push([name, before, !!visibleButton()]);
			chatEnabled.set(false);
			host.querySelector<HTMLElement>('.jira-back .codicon-arrow-left')!.click();
			await timeout(0);
		}
		assert.deepStrictEqual(visibility, [
			['Task', false, true], ['Bug', false, true], ['Sub-task', false, true], ['Custom child', false, true],
			['Story', false, false], ['Epic', false, false], [undefined, false, false],
		]);
	});

	test('attaches only the open issue to the agent draft on keyboard activation', async () => {
		const { host, services } = await openPane(async () => ({ issues: [{ key: 'DEMO-2', id: '2' }] }), undefined, undefined, async () => [{ body: 'Private comment' }]);
		ChatContextKeys.enabled.bindTo(services.get(IContextKeyService)).set(true);
		services.stub(IJiraService, 'getIssue', async (key: string) => ({ id: key, key, summary: 'Fix rendering', description: 'Render <tags> as text.', issueType: { id: '1', name: 'Bug' } }));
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
		await openCommentComposer(host);
		const button = Array.from(host.querySelectorAll<HTMLElement>('.jira-details [role="button"]')).find(el => el.textContent === 'Add to Agent')!;
		button.focus();
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
		await timeout(0);
		assert.deepStrictEqual({ focused, attachments: attachments.map(({ kind, id, name, value, icon }) => ({ kind, id, name, value, icon: icon?.id })) }, {
			focused: true, attachments: [{ kind: 'generic', id: 'jira:https://jira.example.org/team/browse/DEMO-2', name: 'DEMO-2', value: 'DEMO-2: Fix rendering\n\nhttps://jira.example.org/team/browse/DEMO-2\n\nRender <tags> as text.', icon: 'bug' }],
		});
	});

	async function openCommentComposer(host: HTMLElement, index = 0) {
		host.querySelectorAll('.monaco-list-row')[index].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		await timeout(0);
		const composer = host.querySelector<HTMLElement>('.jira-comment-composer')!;
		const input = composer.querySelector('textarea')!;
		return {
			input, post: composer.querySelector<HTMLElement>('[role="button"]')!, feedback: composer.querySelector<HTMLElement>('[role="status"]')!,
			type: (text: string) => {
				input.value = text;
				input.dispatchEvent(new mainWindow.Event('input', { bubbles: true }));
			},
		};
	}

	test('posts the exact comment once and refreshes the issue even if the first comment read is still pending', async () => {
		const initialRead = new DeferredPromise<void>();
		const posted = new DeferredPromise<string>();
		const writes: string[][] = [];
		const { host } = await openPane(async () => ({ issues: [{ id: '1', key: 'DEMO-1' }] }), undefined, undefined, async () => {
			if (!posted.isSettled) {
				await initialRead.p;
				return [];
			}
			return [{ author: 'Alex', body: writes[0][1] }];
		}, (key, text) => {
			writes.push([key, text]);
			return posted.p;
		});
		const { input, post, feedback, type } = await openCommentComposer(host);
		type(' \n ');
		post.click();
		const text = '  First line\n<em>Second line</em>  ';
		type(text);
		post.focus();
		post.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
		post.click();
		assert.deepStrictEqual([writes, input.readOnly, post.getAttribute('aria-disabled')], [[['DEMO-1', text]], true, 'true']);
		await posted.complete('42');
		await timeout(0);
		await initialRead.complete();
		await timeout(0);
		assert.deepStrictEqual([host.querySelector('.jira-details p')?.textContent, input.value, post.getAttribute('aria-disabled'), feedback.textContent], [
			`Alex\n${text}`, '', 'true', 'Comment posted.',
		]);
	});

	test('retains the draft on rejection but not after a confirmed post whose comment refresh fails', async () => {
		let attempts = 0;
		const { host } = await openPane(async () => ({ issues: [{ id: '1', key: 'DEMO-1' }] }), undefined, undefined, async () => {
			if (attempts === 2) {
				throw new JiraError('network');
			}
			return [];
		}, async () => {
			if (++attempts === 1) {
				throw new JiraError('permission');
			}
			return '42';
		});
		const { input, post, feedback, type } = await openCommentComposer(host);
		type('My draft');
		post.click();
		await timeout(0);
		assert.deepStrictEqual([input.value, input.readOnly, post.getAttribute('aria-disabled'), feedback.textContent?.includes(new JiraError('permission').message)], ['My draft', false, 'false', true]);
		post.click();
		await timeout(0);
		assert.deepStrictEqual([attempts, input.value, feedback.textContent, host.querySelector('.jira-details')?.textContent?.includes('Could not load comments.')], [2, '', 'Comment posted.', true]);
	});

	test('ignores a late post after switching issues', async () => {
		const posted = new DeferredPromise<string>();
		const reads: string[] = [];
		let postToken: CancellationToken | undefined;
		const { host } = await openPane(async () => ({ issues: ['DEMO-1', 'DEMO-2'].map(key => ({ key, id: key })) }), undefined, undefined, async key => {
			reads.push(key);
			return [];
		}, (_key, _text, token) => {
			postToken = token;
			return posted.p;
		});
		const first = await openCommentComposer(host);
		first.type('First issue');
		first.post.click();
		host.querySelector<HTMLElement>('.jira-back .codicon-arrow-left')!.click();
		const second = await openCommentComposer(host, 1);
		second.type('Second issue draft');
		await posted.complete('42');
		await timeout(0);
		assert.deepStrictEqual([reads, postToken?.isCancellationRequested, second.input.value, second.feedback.textContent], [['DEMO-1', 'DEMO-2'], true, 'Second issue draft', '']);
	});

	test('keeps status borders visible and removes the glow in high contrast', async () => {
		const { host } = await openPane(async () => ({
			issues: [{ id: '1', key: 'DEMO-1', status: { id: '2', name: 'In Review', category: 'indeterminate' } }],
		}));
		const card = host.querySelector<HTMLElement>('.jira-issue-card')!;
		host.style.setProperty('--vscode-strokeThickness', '1px');
		for (const type of [ColorScheme.DARK, ColorScheme.LIGHT, ColorScheme.HIGH_CONTRAST_DARK, ColorScheme.HIGH_CONTRAST_LIGHT]) {
			const theme = ColorThemeData.createUnloadedThemeForThemeType(type);
			host.className = `monaco-workbench ${theme.id}`;
			const color = theme.getColor('jira.inProgressBorder')!;
			host.style.setProperty(asCssVariableName('jira.inProgressBorder'), color.toString());
			const style = mainWindow.getComputedStyle(card);
			assert.deepStrictEqual([style.borderTopStyle, style.borderTopWidth, style.borderTopColor, style.boxShadow !== 'none'], [
				'solid', '1px', `rgb(${color.rgba.r}, ${color.rgba.g}, ${color.rgba.b})`, !isHighContrast(type),
			], type);
		}
	});
});
