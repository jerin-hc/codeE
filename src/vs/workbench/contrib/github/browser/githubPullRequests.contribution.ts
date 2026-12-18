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
import { ViewAction } from '../../../browser/parts/views/viewPane.js';
import { ViewPaneContainer } from '../../../browser/parts/views/viewPaneContainer.js';
import { Extensions, IViewContainersRegistry, IViewsRegistry, ViewContainerLocation, WindowEnablement } from '../../../common/views.js';
import { IViewsService } from '../../../services/views/common/viewsService.js';
import { AccessibilityVerbositySettingId } from '../../accessibility/browser/accessibilityConfiguration.js';
import { GitHubPullRequestsView, ShowTeamReviewRequests } from './githubPullRequestsView.js';

const containerId = 'workbench.view.githubPullRequests';
const viewId = 'workbench.views.githubPullRequests';
const when = ContextKeyExpr.equals('view', viewId);
const container = Registry.as<IViewContainersRegistry>(Extensions.ViewContainersRegistry).registerViewContainer({
	id: containerId,
	title: localize2('github', "GitHub"),
	icon: Codicon.githubInverted,
	order: 3,
	hideIfEmpty: true,
	windowEnablement: WindowEnablement.Editor,
	ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [containerId, { mergeViewWithContainerWhenSingleView: true }]),
}, ViewContainerLocation.AuxiliaryBar);

Registry.as<IViewsRegistry>(Extensions.ViewsRegistry).registerViews([{
	id: viewId,
	name: localize2('pullRequests', "My Open Pull Requests"),
	containerIcon: Codicon.githubInverted,
	canMoveView: true,
	canToggleVisibility: false,
	windowEnablement: WindowEnablement.Editor,
	ctorDescriptor: new SyncDescriptor(GitHubPullRequestsView),
}], container);

registerAction2(class extends ViewAction<GitHubPullRequestsView> {
	constructor() {
		super({
			id: 'githubPullRequests.refresh',
			title: localize2('refresh', "Refresh GitHub Pull Requests"),
			icon: Codicon.refresh,
			viewId,
			menu: { id: MenuId.ViewTitle, when, group: 'navigation', order: 1 },
		});
	}
	runInView(_accessor: ServicesAccessor, view: GitHubPullRequestsView) {
		return view.refresh();
	}
});

registerAction2(class extends ViewAction<GitHubPullRequestsView> {
	constructor() {
		super({
			id: 'githubPullRequests.toggleTeamReviewRequests',
			title: localize2('teamReviewRequests', "Show Team Review Requests"),
			viewId,
			menu: { id: MenuId.ViewTitle, when, group: 'navigation', order: 2 },
			toggled: ShowTeamReviewRequests,
		});
	}
	runInView(_accessor: ServicesAccessor, view: GitHubPullRequestsView) {
		view.toggleTeamReviewRequests();
	}
});

for (const type of [AccessibleViewType.Help, AccessibleViewType.View]) {
	AccessibleViewRegistry.register({
		name: 'githubPullRequests',
		type,
		priority: 100,
		when,
		getProvider(accessor) {
			const view = accessor.get(IViewsService).getActiveViewWithId<GitHubPullRequestsView>(viewId);
			if (!view?.isBodyVisible()) {
				return undefined;
			}
			return new AccessibleContentProvider(AccessibleViewProviderId.GitHubPullRequests, { type, untrustedContent: type === AccessibleViewType.View },
				() => type === AccessibleViewType.Help
					? localize('help', "Repositories group pull request cards you participate in. Each card includes draft, authorship, participation, and your review state. Use Up and Down to navigate, and Left and Right to collapse or expand a repository. Use Tab to reach a card's Open in Browser and Add to Agent actions. Use the view toolbar to include or exclude team review requests and to refresh the list.")
					: view.getAccessibleContent(),
				() => view.focus(), AccessibilityVerbositySettingId.GitHubPullRequests);
		},
	});
}
