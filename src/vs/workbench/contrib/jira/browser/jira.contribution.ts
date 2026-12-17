/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Codicon } from '../../../../base/common/codicons.js';
import { localize, localize2 } from '../../../../nls.js';
import { AccessibleContentProvider, AccessibleViewProviderId, AccessibleViewType } from '../../../../platform/accessibility/browser/accessibleView.js';
import { AccessibleViewRegistry } from '../../../../platform/accessibility/browser/accessibleViewRegistry.js';
import { CONTEXT_ACCESSIBILITY_MODE_ENABLED } from '../../../../platform/accessibility/common/accessibility.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { SyncDescriptor } from '../../../../platform/instantiation/common/descriptors.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { registerIcon } from '../../../../platform/theme/common/iconRegistry.js';
import { ViewPane } from '../../../browser/parts/views/viewPane.js';
import { ViewPaneContainer } from '../../../browser/parts/views/viewPaneContainer.js';
import { Extensions, IViewContainersRegistry, IViewsRegistry, ViewContainerLocation, WindowEnablement } from '../../../common/views.js';
import { IViewsService } from '../../../services/views/common/viewsService.js';
import { AccessibilityVerbositySettingId } from '../../accessibility/browser/accessibilityConfiguration.js';
import '../common/jira.contribution.js';

const containerId = 'workbench.view.jira';
const viewId = 'workbench.views.jira';
const title = localize2('jira', "Jira");
const icon = registerIcon('jira-view-icon', Codicon.issues, localize('jiraViewIcon', "View icon for Jira."));

class JiraViewPane extends ViewPane {
	override shouldShowWelcome(): boolean {
		return true;
	}
}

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
viewsRegistry.registerViewWelcomeContent(viewId, { content: localize('jira.placeholder', "Jira integration is not available yet.") });
viewsRegistry.registerViewWelcomeContent(viewId, {
	content: localize('jira.helpHint', "For keyboard navigation, run Open Accessibility Help from the Command Palette."),
	when: ContextKeyExpr.and(CONTEXT_ACCESSIBILITY_MODE_ENABLED, ContextKeyExpr.has(`config.${AccessibilityVerbositySettingId.Jira}`)),
	order: 10,
});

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
			() => localize('jira.accessibilityHelp', "You are in the Jira placeholder. To return to the editor, use Focus First Editor Group{0}.", '<keybinding:workbench.action.focusFirstEditorGroup>'),
			() => viewsService.getViewWithId(viewId)?.focus(),
			AccessibilityVerbositySettingId.Jira,
		);
	},
});
