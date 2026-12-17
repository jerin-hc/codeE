/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import * as dom from '../../../../../base/browser/dom.js';
import { mainWindow } from '../../../../../base/browser/window.js';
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

	async function openPane(getIssues: IJiraService['getIssues'], query?: string) {
		const services = workbenchInstantiationService(undefined, store);
		services.stub(IViewDescriptorService, { getViewLocationById: () => ViewContainerLocation.AuxiliaryBar, onDidChangeLocation: Event.None });
		services.stub(IPreferencesService, {});
		services.stub(IQuickInputService, { input: async () => query });
		services.stub(IJiraService, { getIssues });
		const host = dom.append(mainWindow.document.body, dom.$('.monaco-workbench'));
		store.add(toDisposable(() => host.remove()));
		host.style.height = '440px';
		host.style.width = '280px';
		const pane = store.add(services.createInstance(TestJiraViewPane, { id: 'testJira', title: 'Jira' }));
		pane.renderBody(host);
		pane.setVisible(true);
		await pane.lastRefresh;
		return { pane, host };
	}

	test('loads assigned workflow cards across pages but leaves custom searches unfiltered and paged', async () => {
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
		assert.deepStrictEqual(cards(), ['ToDo', 'In Progress', 'Paused', 'In-Review']);
		assert.match(pane.getAccessibleContent(), /Paused, Paused .*Created/);
		assert.match(requests[0].jql, /assignee = currentUser\(\).*ORDER BY created DESC/);
		assert.deepStrictEqual(requests.map(request => request.continuation), [undefined, 'next']);

		await pane.search();
		assert.deepStrictEqual({ query: requests.at(-1)?.jql, pages: requests.length, cards: cards() }, {
			query: customQuery, pages: 3, cards: ['Blocked', 'ToDo', 'In Progress'],
		});
	});

	test('places issue-type icons before card titles and includes the Jira type in accessible labels', async () => {
		const types = ['Task', 'Sub-task', 'Story', 'Design step', 'Request'];
		const { host, pane } = await openPane(async request => ({
			issues: types.map((name, i) => ({
				id: String(i), key: `DEMO-${i + 1}`, summary: 'Example', status: { id: '1', name: 'To Do' },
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
		assert.deepStrictEqual(cards, ['codicon-tasklist', 'codicon-type-hierarchy-sub', 'codicon-bookmark', 'codicon-type-hierarchy-sub', 'codicon-issues']
			.map(icon => ({ icon, beforeTitle: true, fontSize: '12px' })));
		assert.match(pane.getAccessibleContent(), /DEMO-4: Example, Design step, To Do/);
	});

	test('keeps status borders visible and removes the glow in high contrast', async () => {
		const { host } = await openPane(async () => ({
			issues: [{ id: '1', key: 'DEMO-1', status: { id: '2', name: 'In Progress' } }],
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
