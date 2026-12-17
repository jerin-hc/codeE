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
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IJiraService } from '../../../../../platform/jira/common/jira.js';
import { JiraSearchRequest } from '../../../../../platform/jira/common/jiraModels.js';
import { IQuickInputService } from '../../../../../platform/quickinput/common/quickInput.js';
import { asCssVariableName } from '../../../../../platform/theme/common/colorUtils.js';
import { ColorScheme, isHighContrast } from '../../../../../platform/theme/common/theme.js';
import { IViewDescriptorService, ViewContainerLocation } from '../../../../common/views.js';
import { IPreferencesService } from '../../../../services/preferences/common/preferences.js';
import { ColorThemeData } from '../../../../services/themes/common/colorThemeData.js';
import { workbenchInstantiationService } from '../../../../test/browser/workbenchTestServices.js';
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

	function createPane(getIssues: IJiraService['getIssues'], query?: string, getDevelopmentStatus: IJiraService['getDevelopmentStatus'] = async () => new Map()) {
		const services = workbenchInstantiationService(undefined, store);
		services.stub(IViewDescriptorService, { getViewLocationById: () => ViewContainerLocation.AuxiliaryBar, onDidChangeLocation: Event.None });
		services.stub(IPreferencesService, {});
		services.stub(IQuickInputService, { input: async () => query });
		services.stub(IJiraService, { getIssues, getDevelopmentStatus, getIssue: async key => ({ id: key, key, description: 'Issue description' }) });
		const host = dom.append(mainWindow.document.body, dom.$('.monaco-workbench'));
		store.add(toDisposable(() => host.remove()));
		host.style.height = '440px';
		host.style.width = '280px';
		const pane = store.add(services.createInstance(TestJiraViewPane, { id: 'testJira', title: 'Jira' }));
		pane.renderBody(host);
		pane.setVisible(true);
		return { pane, host };
	}

	async function openPane(...args: Parameters<typeof createPane>) {
		const result = createPane(...args);
		await result.pane.lastRefresh;
		return result;
	}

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
		const cards = () => Array.from(host.querySelectorAll('.jira-issue-card'), card => card.getAttribute('aria-label')?.split(',')[0]);
		assert.deepStrictEqual(cards(), ['Blocked', 'ToDo', 'In Progress', 'Paused', 'In-Review']);
		assert.match(pane.getAccessibleContent(), /Paused, Paused .*Created/);
		assert.match(requests[0].jql, /assignee = currentUser\(\).*ORDER BY created DESC/);
		assert.deepStrictEqual(requests.map(request => request.continuation), [undefined, 'next']);

		await pane.search();
		assert.deepStrictEqual({ query: requests.at(-1)?.jql, pages: requests.length, cards: cards() }, {
			query: customQuery, pages: 3, cards: ['Blocked', 'ToDo', 'In Progress'],
		});
	});

	test('places status category icons before card titles and includes the Jira type in accessible labels', async () => {
		const types = ['Task', 'Sub-task', 'Story', 'Design step', 'Request'];
		const categories = ['new', 'indeterminate', 'done', undefined, 'unknown'];
		const { host, pane } = await openPane(async request => ({
			issues: types.map((name, i) => ({
				id: String(i), key: `DEMO-${i + 1}`, summary: 'Example', status: { id: '1', name: 'To Do', category: categories[i] },
				issueType: request.fields?.includes('issueType') ? { id: String(i), name, subtask: name === 'Design step' } : undefined,
			})),
		}));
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
		assert.deepStrictEqual(cards, ['codicon-circle-outline', 'codicon-play', 'codicon-pass-filled', 'codicon-issues', 'codicon-issues']
			.map(icon => ({ icon, beforeTitle: true, fontSize: '12px' })));
		assert.match(pane.getAccessibleContent(), /DEMO-4: Example, Design step, To Do/);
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
		});
		await listStarted.p;
		const open = (index: number) => host.querySelectorAll('.monaco-list-row')[index].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		open(0);
		const firstDetailToken = await detailsStarted.p;
		assert.match(pane.getAccessibleContent(), /DEMO-1[\s\S]*Development: Loading[\s\S]*Issue description/);
		host.querySelector<HTMLElement>('.jira-action .monaco-button')!.click();
		await timeout(0);
		open(1);
		await finish.complete();
		await pane.lastRefresh;
		await timeout(0);
		assert.ok(firstDetailToken?.isCancellationRequested);
		assert.match(pane.getAccessibleContent(), /^DEMO-2\n[\s\S]*Development: PR open[\s\S]*Also confirmed: PR merged[\s\S]*Issue description$/);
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
