/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../base/browser/dom.js';
import { status } from '../../../../base/browser/ui/aria/aria.js';
import { IconLabel } from '../../../../base/browser/ui/iconLabel/iconLabel.js';
import { ITreeRenderer } from '../../../../base/browser/ui/tree/tree.js';
import { cancelOnDispose } from '../../../../base/common/cancellation.js';
import { toErrorMessage } from '../../../../base/common/errorMessage.js';
import { isCancellationError } from '../../../../base/common/errors.js';
import { Event } from '../../../../base/common/event.js';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { observableFromEvent } from '../../../../base/common/observable.js';
import { URI } from '../../../../base/common/uri.js';
import { localize } from '../../../../nls.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IContextKey, IContextKeyService, RawContextKey } from '../../../../platform/contextkey/common/contextkey.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { GitHubRequestError } from '../../../../platform/github/common/githubTypes.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { WorkbenchObjectTree } from '../../../../platform/list/browser/listService.js';
import { INotificationService } from '../../../../platform/notification/common/notification.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { asCssVariable, contrastBorder, registerColor } from '../../../../platform/theme/common/colorRegistry.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { IViewPaneOptions, ViewPane } from '../../../browser/parts/views/viewPane.js';
import { IViewDescriptorService } from '../../../common/views.js';
import { GitHubApiClient } from '../../../services/github/browser/githubApiClient.js';
import { AccessibilityVerbositySettingId } from '../../accessibility/browser/accessibilityConfiguration.js';
import { AccessibilityCommandId } from '../../accessibility/common/accessibilityCommands.js';
import { getParticipatingPullRequests, ParticipatingPullRequest, PullRequestParticipation } from '../common/participatingPullRequests.js';
import './media/githubPullRequestsView.css';

interface Row {
	readonly id: string;
	readonly label: string;
	readonly description?: string;
	readonly suffix?: string;
	readonly border?: string;
	readonly url?: URI;
	readonly action?: 'signIn' | 'retry';
}

export const showTeamReviewRequestsKey = 'githubPullRequests.showTeamReviewRequests';
export const ShowTeamReviewRequests = new RawContextKey<boolean>('githubPullRequestsShowTeamReviewRequests', false);

interface PullRequestTemplate {
	readonly container: HTMLElement;
	readonly label: IconLabel;
	readonly metadata: HTMLElement;
}

interface TreeElement {
	readonly element: Row;
	readonly children: TreeElement[];
}

function cardBorder(id: string, dark: string, light: string, description: string): string {
	return asCssVariable(registerColor(id, { dark, light, hcDark: contrastBorder, hcLight: contrastBorder }, description));
}

const authoredBorder = cardBorder('githubPullRequests.authoredBorder', '#39FF88', '#008747', localize('authoredBorder', "Card border for pull requests you authored."));
const approvedBorder = cardBorder('githubPullRequests.approvedBorder', '#FFEF36', '#997500', localize('approvedBorder', "Card border for pull requests you approved."));
const reviewedBorder = cardBorder('githubPullRequests.reviewedBorder', '#FF8A26', '#C45000', localize('reviewedBorder', "Card border for pull requests you reviewed."));
const requestedBorder = cardBorder('githubPullRequests.requestedBorder', '#42DAFF', '#007899', localize('requestedBorder', "Card border for pull requests awaiting your review."));
const participantBorder = cardBorder('githubPullRequests.participantBorder', '#C296FF', '#8640C9', localize('participantBorder', "Card border for other pull requests you participate in."));

function participationBorder(item: ParticipatingPullRequest): string {
	if (item.participation.includes('author')) {
		return authoredBorder;
	}
	if (item.viewerReview === 'APPROVED') {
		return approvedBorder;
	}
	if (item.viewerReview || item.participation.includes('reviewer')) {
		return reviewedBorder;
	}
	return item.reviewRequest ? requestedBorder : participantBorder;
}

function rowText(row: Row): string {
	const label = row.description ? localize('row', "{0}: {1}", row.label, row.description) : row.label;
	return row.suffix ? localize('rowWithMetadata', "{0}, {1}", label, row.suffix) : label;
}

function participationLabel(participation: PullRequestParticipation): string {
	switch (participation) {
		case 'author':
			return localize('authoredByYou', "Authored by you");
		case 'reviewRequested':
			return localize('reviewRequested', "Review requested");
		case 'reviewer':
			return localize('reviewedByYou', "Reviewed by you");
		case 'participant':
			return localize('participant', "Participant");
	}
}

function reviewLabel(pullRequest: ParticipatingPullRequest): string | undefined {
	const labels: string[] = [];
	if (pullRequest.reviewRequest === 'direct') {
		labels.push(localize('directReviewRequested', "Direct review requested"));
	} else if (pullRequest.reviewRequest === 'team') {
		labels.push(localize('teamReviewRequested', "Team review requested"));
	}
	switch (pullRequest.viewerReview) {
		case 'APPROVED':
			labels.push(localize('approvedByYou', "Approved by you"));
			break;
		case 'CHANGES_REQUESTED':
			labels.push(localize('changesRequestedByYou', "Changes requested by you"));
			break;
		case 'COMMENTED':
			labels.push(localize('commentedByYou', "Reviewed by you"));
			break;
		case 'DISMISSED':
			labels.push(localize('dismissedReview', "Your review was dismissed"));
			break;
	}
	return labels.length ? labels.join(' · ') : undefined;
}

function repositoryName(pullRequest: ParticipatingPullRequest): string {
	const path = URI.parse(pullRequest.repository_url).path;
	const marker = '/repos/';
	const markerIndex = path.lastIndexOf(marker);
	return path.slice(markerIndex < 0 ? 0 : markerIndex + marker.length).split('/').filter(Boolean).slice(0, 2).join('/');
}

function repositoryDescription(count: number): string {
	return count === 1
		? localize('onePullRequest', "1 pull request")
		: localize('pullRequestCount', "{0} pull requests", count);
}

function accessibleContent(elements: readonly TreeElement[], depth = 0, parent?: Row): string[] {
	const content: string[] = [];
	for (const { element, children } of elements) {
		const indentation = '  '.repeat(depth);
		const label = parent ? localize('childRow', "{0} (under {1})", rowText(element), parent.label) : rowText(element);
		content.push(`${indentation}${label}`);
		content.push(...accessibleContent(children, depth + 1, element));
	}
	return content;
}

export class GitHubPullRequestsView extends ViewPane {
	private readonly client: GitHubApiClient;
	private readonly request = this._register(new DisposableStore());
	private tree!: WorkbenchObjectTree<Row>;
	private roots: TreeElement[] = [];
	private showTeamReviewRequests = false;
	private hasLoaded = false;
	private readonly showTeamReviewRequestsContext: IContextKey<boolean>;

	constructor(
		options: IViewPaneOptions,
		@IKeybindingService keybindingService: IKeybindingService,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IConfigurationService configurationService: IConfigurationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IViewDescriptorService viewDescriptorService: IViewDescriptorService,
		@IInstantiationService instantiationService: IInstantiationService,
		@IOpenerService openerService: IOpenerService,
		@IThemeService themeService: IThemeService,
		@IHoverService hoverService: IHoverService,
		@INotificationService private readonly notifications: INotificationService,
		@IStorageService private readonly storageService: IStorageService,
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
		this.client = this._register(instantiationService.createInstance(GitHubApiClient));
		this.showTeamReviewRequests = storageService.getBoolean(showTeamReviewRequestsKey, StorageScope.PROFILE, false);
		this.showTeamReviewRequestsContext = ShowTeamReviewRequests.bindTo(this.scopedContextKeyService);
		this.showTeamReviewRequestsContext.set(this.showTeamReviewRequests);
	}

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);
		const renderer: ITreeRenderer<Row, void, PullRequestTemplate> = {
			templateId: 'githubPullRequest',
			renderTemplate: parent => {
				const container = dom.append(parent, dom.$('.github-pull-request-row'));
				return { container, label: new IconLabel(container), metadata: dom.append(container, dom.$('.github-pull-request-metadata')) };
			},
			renderElement: ({ element }, _index, template) => {
				const card = !!element.url;
				template.container.classList.toggle('github-pull-request-card', card);
				template.container.style.setProperty('--github-pr-card-border', element.border ?? '');
				template.metadata.hidden = !card;
				template.label.setLabel(element.label, card ? undefined : element.description, { suffix: element.suffix, title: rowText(element) });
				template.metadata.textContent = element.description ?? '';
			},
			disposeTemplate: template => template.label.dispose(),
		};
		const ariaLabel = observableFromEvent(this, Event.any(this.configurationService.onDidChangeConfiguration, this.keybindingService.onDidUpdateKeybindings), () => {
			const label = localize('list', "My open GitHub pull requests");
			if (!this.configurationService.getValue(AccessibilityVerbositySettingId.GitHubPullRequests)) {
				return label;
			}
			const key = this.keybindingService.lookupKeybinding(AccessibilityCommandId.OpenAccessibilityHelp)?.getAriaLabel();
			return key ? localize('hint', "{0}, use {1} for accessibility help", label, key) : localize('hintCommand', "{0}, run Open Accessibility Help for keyboard navigation", label);
		});
		this.tree = this._register(this.instantiationService.createInstance(WorkbenchObjectTree<Row>, 'GitHubPullRequests', container,
			{ getHeight: row => row.url ? 66 : 22, getTemplateId: () => renderer.templateId }, [renderer], {
				collapseByDefault: false,
				expandOnlyOnTwistieClick: true,
				expandOnDoubleClick: false,
				identityProvider: { getId: row => row.id },
				accessibilityProvider: { getWidgetAriaLabel: () => ariaLabel, getAriaLabel: rowText },
				keyboardNavigationLabelProvider: { getKeyboardNavigationLabel: rowText },
				multipleSelectionSupport: false,
				horizontalScrolling: false,
				overrideStyles: this.getLocationBasedColors().listOverrideStyles,
			}));
		this._register(this.tree.onDidOpen(async ({ element }) => {
			if (element?.url) {
				if (element.url.scheme !== 'https' || !await this.openerService.open(element.url, { openExternal: true, fromUserGesture: true })) {
					this.notifications.error(localize('openFailed', "Could not open the GitHub pull request."));
				}
			} else if (element?.action) {
				await this.refresh(element.action === 'signIn');
			}
		}));
		this._register(Event.runAndSubscribe(this.onDidChangeBodyVisibility, () => {
			if (this.isBodyVisible()) {
				if (!this.hasLoaded) {
					void this.refresh();
				}
			} else {
				this.request.clear();
			}
		}));
		this._register(this.client.onDidChange(() => {
			this.hasLoaded = false;
			this.request.clear();
			this.setRows([]);
			if (this.isBodyVisible()) {
				void this.refresh();
			}
		}));
	}

	override focus(): void {
		if (this.tree) {
			this.tree.domFocus();
		} else {
			super.focus();
		}
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
		this.tree?.layout(height, width);
	}

	getAccessibleContent(): string {
		return accessibleContent(this.roots).join('\n');
	}

	toggleTeamReviewRequests(): void {
		this.showTeamReviewRequests = !this.showTeamReviewRequests;
		this.storageService.store(showTeamReviewRequestsKey, this.showTeamReviewRequests, StorageScope.PROFILE, StorageTarget.USER);
		this.showTeamReviewRequestsContext.set(this.showTeamReviewRequests);
		void this.refresh();
	}

	private setRows(roots: TreeElement[]): void {
		this.roots = roots;
		this.tree.setChildren(null, roots);
		const first = roots[0]?.element;
		if (first) {
			this.tree.setFocus([first]);
			this.tree.reveal(first);
		}
	}

	async refresh(signIn = false): Promise<void> {
		this.hasLoaded = false;
		this.request.clear();
		const token = cancelOnDispose(this.request);
		this.setRows([{ element: { id: 'loading', label: localize('loading', "Loading pull requests...") }, children: [] }]);
		try {
			if (signIn) {
				await this.client.authenticate(['repo'], token);
			}
			const result = await this.client.withClient((client, cancellation) => getParticipatingPullRequests(client, cancellation), token);
			if (token.isCancellationRequested) {
				return;
			}
			const repositories = new Map<string, ParticipatingPullRequest[]>();
			const visiblePullRequests = result.pullRequests.filter(pullRequest =>
				this.showTeamReviewRequests ||
				pullRequest.reviewRequest !== 'team' ||
				pullRequest.participation.some(participation => participation !== 'reviewRequested'));
			for (const pullRequest of visiblePullRequests) {
				const repository = repositoryName(pullRequest);
				const pullRequests = repositories.get(repository) ?? [];
				pullRequests.push(pullRequest);
				repositories.set(repository, pullRequests);
			}
			const roots: TreeElement[] = [...repositories].map(([repository, pullRequests]) => ({
				element: { id: `repository:${repository}`, label: repository, description: repositoryDescription(pullRequests.length) },
				children: pullRequests.map(item => {
					const url = URI.parse(item.html_url);
					return {
						element: {
							id: `pullRequest:${item.id}`,
							border: participationBorder(item),
							label: localize('pullRequestTitle', "#{0} {1}", item.number, item.title),
							description: [
								item.isDraft ? localize('draft', "Draft") : undefined,
								item.participation.map(participationLabel).join(' · '),
								reviewLabel(item),
							].filter(Boolean).join(' · '),
							url,
						},
						children: [],
					};
				}),
			}));
			if (result.incomplete) {
				roots.unshift({ element: { id: 'partial', label: localize('partial', "GitHub returned partial results. Retry"), action: 'retry' }, children: [] });
			} else if (!roots.length) {
				roots.push({ element: { id: 'empty', label: localize('empty', "No open pull requests involve you.") }, children: [] });
			}
			this.hasLoaded = true;
			this.setRows(roots);
			status(result.incomplete || !visiblePullRequests.length ? rowText(roots[0].element) : localize('count', "Open pull requests: {0}", visiblePullRequests.length));
		} catch (error) {
			if (token.isCancellationRequested) {
				return;
			}
			const row: Row = error instanceof GitHubRequestError && error.kind === 'authentication' || signIn && isCancellationError(error)
				? { id: 'signIn', label: localize('signIn', "Sign in to GitHub with Repository Access"), action: 'signIn' }
				: { id: 'retry', label: localize('retry', "Retry Loading Pull Requests"), description: toErrorMessage(error), action: 'retry' };
			this.setRows([{ element: row, children: [] }]);
			status(rowText(row));
		}
	}
}
