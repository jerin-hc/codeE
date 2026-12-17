/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Codicon } from '../../../../base/common/codicons.js';
import { localize, localize2 } from '../../../../nls.js';
import { AccessibleContentProvider, AccessibleViewProviderId, AccessibleViewType } from '../../../../platform/accessibility/browser/accessibleView.js';
import { AccessibleViewRegistry } from '../../../../platform/accessibility/browser/accessibleViewRegistry.js';
import { MenuId, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { SyncDescriptor } from '../../../../platform/instantiation/common/descriptors.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { registerIcon } from '../../../../platform/theme/common/iconRegistry.js';
import { ViewAction } from '../../../browser/parts/views/viewPane.js';
import { ViewPaneContainer } from '../../../browser/parts/views/viewPaneContainer.js';
import { Extensions, IViewContainersRegistry, IViewsRegistry, ViewContainerLocation, WindowEnablement } from '../../../common/views.js';
import { IViewsService } from '../../../services/views/common/viewsService.js';
import { AccessibilityVerbositySettingId } from '../../accessibility/browser/accessibilityConfiguration.js';
import '../common/jira.contribution.js';
import { jiraHasCredentials, JiraViewPane } from './jiraViewPane.js';

const containerId = 'workbench.view.jira';
const viewId = 'workbench.views.jira';
const title = localize2('jira', "Jira");
const icon = registerIcon('jira-view-icon', Codicon.issues, localize('jiraViewIcon', "View icon for Jira."));

const container = Registry.as<IViewContainersRegistry>(Extensions.ViewContainersRegistry).registerViewContainer({
	id: containerId,
	title,
	icon,
	order: 2,
	hideIfEmpty: true,
	windowEnablement: WindowEnablement.Editor,
	ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [containerId, { mergeViewWithContainerWhenSingleView: true }]),
}, ViewContainerLocation.AuxiliaryBar);

const viewsRegistry = Registry.as<IViewsRegistry>(Extensions.ViewsRegistry);
viewsRegistry.registerViews([{
	id: viewId,
	name: title,
	containerIcon: icon,
	canMoveView: true,
	canToggleVisibility: false,
	windowEnablement: WindowEnablement.Editor,
	ctorDescriptor: new SyncDescriptor(JiraViewPane),
}], container);

const whenProvisioned = ContextKeyExpr.and(ContextKeyExpr.equals('view', viewId), jiraHasCredentials);
for (const action of [
	{ id: 'jira.search', title: localize2('jira.search', "Search Jira Issues..."), icon: Codicon.search, group: 'navigation', order: 1, run: (view: JiraViewPane) => view.search() },
	{ id: 'jira.refresh', title: localize2('jira.refresh', "Refresh Jira Issues"), icon: Codicon.refresh, group: 'navigation', order: 2, run: (view: JiraViewPane) => view.refresh() },
	{ id: 'jira.disconnect', title: localize2('jira.disconnect', "Disconnect from Jira"), icon: Codicon.signOut, group: '4_manage', order: 1, run: (view: JiraViewPane) => view.disconnect() },
]) {
	registerAction2(class extends ViewAction<JiraViewPane> {
		constructor() {
			super({ id: action.id, title: action.title, icon: action.icon, viewId, menu: { id: MenuId.ViewTitle, when: whenProvisioned, group: action.group, order: action.order } });
		}
		runInView(_accessor: ServicesAccessor, view: JiraViewPane) {
			return action.run(view);
		}
	});
}

AccessibleViewRegistry.register({
	name: 'jira',
	type: AccessibleViewType.Help,
	priority: 100,
	when: ContextKeyExpr.equals('view', viewId),
	getProvider(accessor) {
		const viewsService = accessor.get(IViewsService);
		return new AccessibleContentProvider(
			AccessibleViewProviderId.Jira,
			{ type: AccessibleViewType.Help },
			() => localize('jira.accessibilityHelp', "Use Up and Down to navigate Jira issues. In My active issues, use Right and Left to expand and collapse parents. Issues labeled parent context explain where your assigned work belongs. Press Enter for issue details, or press Tab then Enter to open the focused issue in your browser. Use Back to Results to return from details. Use the view toolbar to search with JQL or refresh results. To return to the editor, use Focus First Editor Group{0}.", '<keybinding:workbench.action.focusFirstEditorGroup>'),
			() => viewsService.getViewWithId(viewId)?.focus(),
			AccessibilityVerbositySettingId.Jira,
		);
	},
});

AccessibleViewRegistry.register({
	name: 'jira',
	type: AccessibleViewType.View,
	priority: 100,
	when: ContextKeyExpr.equals('view', viewId),
	getProvider(accessor) {
		const view = accessor.get(IViewsService).getActiveViewWithId<JiraViewPane>(viewId);
		if (view?.isBodyVisible()) {
			return new AccessibleContentProvider(AccessibleViewProviderId.Jira, { type: AccessibleViewType.View }, () => view.getAccessibleContent(), () => view.focus(), AccessibilityVerbositySettingId.Jira);
		}
		return undefined;
	},
});
