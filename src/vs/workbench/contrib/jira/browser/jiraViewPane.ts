/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../base/browser/dom.js';
import { Button } from '../../../../base/browser/ui/button/button.js';
import { IHoverDelegate } from '../../../../base/browser/ui/hover/hoverDelegate.js';
import { createInstantHoverDelegate } from '../../../../base/browser/ui/hover/hoverDelegateFactory.js';
import { IconLabel } from '../../../../base/browser/ui/iconLabel/iconLabel.js';
import { InputBox } from '../../../../base/browser/ui/inputbox/inputBox.js';
import { ITreeRenderer } from '../../../../base/browser/ui/tree/tree.js';
import { Action } from '../../../../base/common/actions.js';
import { CancellationToken, cancelOnDispose } from '../../../../base/common/cancellation.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { safeIntl } from '../../../../base/common/date.js';
import { toErrorMessage } from '../../../../base/common/errorMessage.js';
import { Event } from '../../../../base/common/event.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { regionalLocale } from '../../../../base/common/platform.js';
import Severity from '../../../../base/common/severity.js';
import { themeColorFromId, ThemeIcon } from '../../../../base/common/themables.js';
import { localize } from '../../../../nls.js';
import { CONTEXT_ACCESSIBILITY_MODE_ENABLED } from '../../../../platform/accessibility/common/accessibility.js';
import { WorkbenchToolBar } from '../../../../platform/actions/browser/toolbar.js';
import { ChatAIDisabledSettingId } from '../../../../platform/chat/common/chatSettings.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ContextKeyExpr, IContextKeyService, RawContextKey } from '../../../../platform/contextkey/common/contextkey.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IJiraService, JiraError } from '../../../../platform/jira/common/jira.js';
import { maxJiraPageSize, readJiraConfiguration } from '../../../../platform/jira/common/jiraConfiguration.js';
import { isJiraAccountEmail, isJiraIssueKey, JiraDevelopmentStatus, JiraIssue, JiraIssueType } from '../../../../platform/jira/common/jiraModels.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { WorkbenchObjectTree } from '../../../../platform/list/browser/listService.js';
import { INotificationService } from '../../../../platform/notification/common/notification.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { defaultButtonStyles, defaultInputBoxStyles } from '../../../../platform/theme/browser/defaultStyles.js';
import { asCssVariable, chartsBlue, chartsGreen, chartsPurple, chartsRed, contrastBorder, registerColor } from '../../../../platform/theme/common/colorRegistry.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { IViewPaneOptions, ViewPane } from '../../../browser/parts/views/viewPane.js';
import { IViewDescriptorService } from '../../../common/views.js';
import { IPreferencesService } from '../../../services/preferences/common/preferences.js';
import { AccessibilityVerbositySettingId } from '../../accessibility/browser/accessibilityConfiguration.js';
import { IChatWidgetService } from '../../chat/browser/chat.js';
import { ChatContextKeys } from '../../chat/common/actions/chatContextKeys.js';
import { ChatConfiguration, ChatModeKind } from '../../chat/common/constants.js';
import { getJiraIssueAncestors, jiraCardFields, jiraHierarchyFields } from '../common/jiraIssueHierarchy.js';
import './media/jiraViewPane.css';

const defaultQuery = 'assignee = currentUser() AND statusCategory != Done ORDER BY created DESC, key ASC';
const createdDateFormat = safeIntl.DateTimeFormat(regionalLocale, { dateStyle: 'medium' });
const commentDateFormat = safeIntl.DateTimeFormat(regionalLocale, { dateStyle: 'medium', timeStyle: 'short' });
export const jiraHasCredentials = new RawContextKey<boolean>('jiraHasCredentials', false);
const addToAgentWhen = ContextKeyExpr.and(
	ChatContextKeys.enabled, ChatContextKeys.Setup.hidden.negate(), ChatContextKeys.Setup.disabledInWorkspace.negate(),
	ContextKeyExpr.not(`config.${ChatAIDisabledSettingId}`), ContextKeyExpr.has(`config.${ChatConfiguration.AgentEnabled}`),
)!;

function cardBorder(id: string, dark: string, light: string, description: string): string {
	return asCssVariable(registerColor(id, { dark, light, hcDark: contrastBorder, hcLight: contrastBorder }, description));
}

/** Colors follow Jira's status category colors (blue-gray, yellow, green); the keys are Jira's status category keys. */
const defaultCardBorder = cardBorder('jira.issueBorder', '#6B778C', '#6B778C', localize('issueBorder', "Card border for Jira issues without a status category."));
const statusBorders = new Map([
	['new', cardBorder('jira.toDoBorder', '#97A0AF', '#42526E', localize('toDoBorder', "Card border for Jira issues in the To Do status category."))],
	['indeterminate', cardBorder('jira.inProgressBorder', '#FFC400', '#FF991F', localize('inProgressBorder', "Card border for Jira issues in the In Progress status category."))],
	['done', cardBorder('jira.doneBorder', '#36B37E', '#00875A', localize('doneBorder', "Card border for Jira issues in the Done status category."))],
]);

const issueTypeIcons = new Map<string, ThemeIcon>([
	['epic', { id: Codicon.zap.id, color: themeColorFromId(chartsPurple) }],
	['story', { id: Codicon.bookmark.id, color: themeColorFromId(chartsGreen) }],
	['task', { id: Codicon.check.id, color: themeColorFromId(chartsBlue) }],
	['subtask', { id: Codicon.listTree.id, color: themeColorFromId(chartsBlue) }],
	['bug', { id: Codicon.bug.id, color: themeColorFromId(chartsRed) }],
	['improvement', { id: Codicon.arrowUp.id, color: themeColorFromId(chartsGreen) }],
	['new feature', { id: Codicon.lightbulb.id, color: themeColorFromId(chartsGreen) }],
]);

function issueTypeKey(type: JiraIssueType | undefined): string {
	const name = type?.name.trim().toLowerCase() ?? '';
	return type?.subtask || name === 'sub-task' || name === 'sub task' ? 'subtask' : name;
}

function issueTypeIcon(type: JiraIssueType | undefined): ThemeIcon {
	return issueTypeIcons.get(issueTypeKey(type)) ?? Codicon.issues;
}

function issueTitle(issue: JiraIssue): string {
	return issue.summary ? localize('issueTitle', "{0}: {1}", issue.key, issue.summary) : issue.key;
}

function issueBrowseUrl(configuration: IConfigurationService, key: string): string {
	if (!isJiraIssueKey(key)) {
		throw new JiraError('invalidIssueKey');
	}
	return `${readJiraConfiguration(configuration).baseUrl}/browse/${encodeURIComponent(key)}`;
}

function issueMetadata(issue: JiraIssue): string {
	const status = issue.status?.name;
	if (issue.created === undefined) {
		return status ?? '';
	}
	const date = createdDateFormat.value.format(issue.created);
	return status ? localize('statusCreated', "{0} \u00b7 Created {1}", status, date) : localize('created', "Created {0}", date);
}

interface JiraCard extends JiraIssue {
	readonly contextOnly?: boolean;
	development?: JiraDevelopmentStatus;
}

const prCreatedSignal = ['hasPullRequest', localize('prCreated', "PR created")] as const;
const developmentSignals = [
	['hasOpenPullRequest', localize('prOpen', "PR open")],
	['hasMergedPullRequest', localize('prMerged', "PR merged")],
	prCreatedSignal,
	['hasCommit', localize('commitLinked', "Commit linked")],
	['branchCreated', localize('branchCreated', "Branch created")],
] as const;

function developmentLabel(status: JiraDevelopmentStatus | undefined, detailed = false): string {
	if (!status) {
		return localize('developmentLoading', "Development: Loading\u2026");
	}
	const known = developmentSignals.filter(([key]) => status[key]);
	const missing = developmentSignals.filter(([key]) => status[key] === undefined);
	const activity = known[0]?.[0] === 'hasMergedPullRequest' && status.hasOpenPullRequest === undefined
		? prCreatedSignal : known[0];
	const summary = activity?.[1] ?? (missing.length ? localize('developmentUnavailable', "Unavailable") : localize('noDevelopment', "No linked development activity"));
	const label = localize('development', "Development: {0}", summary);
	if (!detailed) {
		return label;
	}
	const other = known.filter(signal => signal !== activity);
	return [
		label,
		other.length ? localize('developmentAlsoConfirmed', "Also confirmed: {0}", other.map(([, name]) => name).join(', ')) : undefined,
		missing.length ? localize('developmentMissing', "Unavailable: {0}", missing.map(([, name]) => name).join(', ')) : undefined,
	].filter(Boolean).join('\n');
}

function cardDescription(issue: JiraCard): string {
	return issue.contextOnly ? localize('parentContext', "Parent context") : developmentLabel(issue.development);
}

function issueLabel(issue: JiraCard): string {
	const title = issue.issueType?.name ? localize('issueTitleWithType', "{0}, {1}", issueTitle(issue), issue.issueType.name) : issueTitle(issue);
	const metadata = issueMetadata(issue);
	return metadata
		? localize('issueLabelWithMetadata', "{0}, {1}, {2}", title, metadata, cardDescription(issue))
		: localize('issueLabel', "{0}, {1}", title, cardDescription(issue));
}

class JiraIssueCard extends Disposable {
	private readonly container: HTMLElement;
	private readonly label: IconLabel;
	private readonly openInWeb: Action;
	private key = '';

	constructor(
		parent: HTMLElement,
		hoverDelegate: IHoverDelegate,
		@IInstantiationService instantiationService: IInstantiationService,
		@IConfigurationService configurationService: IConfigurationService,
		@IOpenerService openerService: IOpenerService,
		@INotificationService notificationService: INotificationService,
	) {
		super();
		this.container = dom.append(parent, dom.$('.jira-issue-card'));
		this.label = this._register(new IconLabel(this.container));
		this.openInWeb = this._register(new Action('jira.openInWeb', '', ThemeIcon.asClassName(Codicon.globe), true, async () => {
			const key = this.key;
			if (!await openerService.open(issueBrowseUrl(configurationService, key), { openExternal: true, fromUserGesture: true })) {
				throw new Error(localize('openIssueFailed', "Could not open {0} in your browser.", key));
			}
		}));
		const toolbar = this._register(instantiationService.createInstance(WorkbenchToolBar, this.container, { hoverDelegate }));
		this._register(toolbar.actionRunner.onDidRun(({ error }) => {
			if (error) {
				notificationService.error(error);
			}
		}));
		toolbar.setActions([this.openInWeb]);
	}

	render(issue: JiraCard): void {
		this.key = issue.key;
		this.openInWeb.label = localize('openIssueInWeb', "Open {0} in Browser", issue.key);
		const icon = issueTypeIcon(issue.issueType);
		const type = issue.issueType?.name;
		const metadata = issueMetadata(issue);
		const suffix = type && metadata ? localize('issueTypeAndMetadata', "{0} \u00b7 {1}", type, metadata) : type || metadata;
		this.label.setLabel(issueTitle(issue), cardDescription(issue), {
			suffix, title: issueLabel(issue), iconPath: icon, iconColor: icon.color && asCssVariable(icon.color.id),
		});
		this.container.style.setProperty('--jira-card-border', statusBorders.get(issue.status?.category ?? '') ?? defaultCardBorder);
	}
}

interface JiraTreeElement {
	readonly element: JiraCard;
	readonly children: JiraTreeElement[];
}

function issueTree(cards: ReadonlyMap<string, JiraCard>, grouped: boolean): JiraTreeElement[] {
	const roots: JiraTreeElement[] = [];
	const placed = new Map<JiraCard, JiraTreeElement>();
	for (const card of cards.values()) {
		const path = new Set<JiraCard>();
		let current: JiraCard | undefined = card;
		while (current && !placed.has(current) && !path.has(current)) {
			path.add(current);
			current = grouped && current.parentKey ? cards.get(current.parentKey.toUpperCase()) : undefined;
		}
		let children = (current && placed.get(current)?.children) ?? roots;
		for (const element of [...path].reverse()) {
			const node: JiraTreeElement = { element, children: [] };
			children.push(node);
			placed.set(element, node);
			children = node.children;
		}
	}
	return roots;
}

interface PaneButton {
	label: string;
	run(): void;
}

export class JiraViewPane extends ViewPane {
	private readonly operation = this._register(new DisposableStore());
	private readonly detailControls = this._register(new DisposableStore());
	private readonly queryPrompt = this._register(new DisposableStore());
	private readonly authenticationNotification = this._register(new MutableDisposable());
	private authenticationNotified = false;
	private readonly hasCredentials = jiraHasCredentials.bindTo(this.scopedContextKeyService);
	private query: string | undefined;
	private continuation: string | undefined;
	private needsRefresh = true;
	private root!: HTMLElement;
	private backContainer!: HTMLElement;
	private message!: HTMLElement;
	private details!: HTMLElement;
	private listContainer!: HTMLElement;
	private tree!: WorkbenchObjectTree<JiraCard>;
	private readonly cards = new Map<string, JiraCard>();
	private button!: Button;
	private buttonContainer!: HTMLElement;
	private buttonAction?: PaneButton;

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
		@IJiraService private readonly jira: IJiraService,
		@IQuickInputService private readonly quickInput: IQuickInputService,
		@IPreferencesService private readonly preferences: IPreferencesService,
		@IChatWidgetService private readonly chatWidgets: IChatWidgetService,
		@ICommandService private readonly commands: ICommandService,
		@INotificationService private readonly notifications: INotificationService,
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
	}

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);
		this.root = dom.append(container, dom.$('.jira-pane'));
		const hoverDelegate = this._register(createInstantHoverDelegate());
		const header = dom.append(this.root, dom.$('.jira-header'));
		this.backContainer = dom.append(header, dom.$('.jira-back'));
		const backToolbar = this._register(this.instantiationService.createInstance(WorkbenchToolBar, this.backContainer, {
			ariaLabel: localize('issueNavigation', "Issue navigation"), hoverDelegate,
		}));
		backToolbar.setActions([this._register(new Action('jira.backToResults', localize('back', "Back to Results"), ThemeIcon.asClassName(Codicon.arrowLeft), true, () => this.backToResults()))]);
		this.message = dom.append(header, dom.$('.jira-message', { role: 'status', tabindex: -1 }));
		this.listContainer = dom.append(this.root, dom.$('.jira-list'));
		const issueRenderer: ITreeRenderer<JiraCard, void, JiraIssueCard> = {
			templateId: 'jiraIssue',
			renderTemplate: parent => this.instantiationService.createInstance(JiraIssueCard, parent, hoverDelegate),
			renderElement: ({ element }, _index, card) => card.render(element),
			disposeTemplate: card => card.dispose(),
		};
		this.tree = this._register(this.instantiationService.createInstance(WorkbenchObjectTree<JiraCard>, 'JiraIssues', this.listContainer,
			{ getHeight: () => 82, getTemplateId: () => issueRenderer.templateId }, [issueRenderer], {
				multipleSelectionSupport: false,
				collapseByDefault: false,
				expandOnlyOnTwistieClick: true,
				expandOnDoubleClick: false,
				identityProvider: { getId: issue => issue.id },
				accessibilityProvider: { getWidgetAriaLabel: () => localize('issues', "Jira issues"), getAriaLabel: issueLabel },
				keyboardNavigationLabelProvider: { getKeyboardNavigationLabel: issueTitle },
				overrideStyles: this.getLocationBasedColors().listOverrideStyles,
			}));
		this._register(this.tree.onDidOpen(({ element }) => {
			if (element) {
				void this.openIssue(element);
			}
		}));
		this.details = dom.append(this.root, dom.$('.jira-details', { tabindex: 0, role: 'region', 'aria-label': localize('details', "Issue details") }));
		this.buttonContainer = dom.append(this.root, dom.$('.jira-action'));
		this.button = this._register(new Button(this.buttonContainer, defaultButtonStyles));
		this._register(this.button.onDidClick(() => this.buttonAction?.run()));

		const hint = dom.append(this.root, dom.$('.jira-hint', {}, localize('helpHint', "For keyboard navigation, run Open Accessibility Help from the Command Palette.")));
		const showHint = ContextKeyExpr.and(CONTEXT_ACCESSIBILITY_MODE_ENABLED, ContextKeyExpr.has(`config.${AccessibilityVerbositySettingId.Jira}`))!;
		const hintKeys = new Set(showHint.keys());
		this._register(Event.runAndSubscribe(Event.filter(this.contextKeyService.onDidChangeContext, e => e.affectsSome(hintKeys)), () => {
			hint.hidden = !this.contextKeyService.contextMatchesRules(showHint);
		}));

		this.present('');
		this._register(this.configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('jira')) {
				this.operation.clear();
				this.queryPrompt.clear();
				if (e.affectsConfiguration('jira.baseUrl') || e.affectsConfiguration('jira.deployment')) {
					this.query = undefined;
					this.hasCredentials.reset();
					this.resetAuthenticationNotification();
				}
				this.clearResults();
				this.present('');
				this.needsRefresh = true;
				if (this.isBodyVisible()) {
					void this.refresh();
				}
			}
		}));
		this._register(Event.runAndSubscribe(this.onDidChangeBodyVisibility, () => {
			if (this.needsRefresh && this.isBodyVisible()) {
				void this.refresh();
			}
		}));
	}

	override focus(): void {
		if (!this.tree) {
			super.focus();
		} else if (!this.details.hidden) {
			this.details.focus();
		} else if (!this.listContainer.hidden) {
			this.tree.domFocus();
		} else if (this.buttonAction) {
			this.button.focus();
		} else {
			this.message.focus();
		}
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
		this.tree?.layout(this.listContainer.clientHeight, width);
	}

	private present(message: string, action?: PaneButton, details?: HTMLElement): void {
		const hadFocus = dom.isAncestorOfActiveElement(this.root);
		const focusLeavingList = dom.isAncestorOfActiveElement(this.listContainer) && (!this.cards.size || details !== undefined);
		const focusLeavingDetails = (dom.isAncestorOfActiveElement(this.details) || dom.isAncestorOfActiveElement(this.backContainer)) && details === undefined;
		const focusLeavingButton = dom.isAncestorOfActiveElement(this.buttonContainer) && !action;
		this.detailControls.clear();
		this.message.textContent = message;
		dom.reset(this.details, details ?? '');
		this.details.hidden = details === undefined;
		this.backContainer.hidden = this.details.hidden;
		this.listContainer.hidden = !this.cards.size || details !== undefined;
		this.buttonAction = action;
		this.buttonContainer.hidden = !action;
		if (action) {
			this.button.label = action.label;
		}
		if (!this.listContainer.hidden) {
			this.tree.layout(this.listContainer.clientHeight, this.listContainer.clientWidth);
		}
		if (hadFocus && (focusLeavingList || focusLeavingDetails || focusLeavingButton || dom.isActiveElement(this.message))) {
			this.focus();
		}
	}

	getAccessibleContent(): string {
		const lines = [this.message.textContent, this.details.hidden ? undefined : this.details.innerText];
		if (!this.listContainer.hidden) {
			const appendChildren = (parent: JiraCard | null, depth: number) => {
				for (const { element } of this.tree.getNode(parent).children) {
					if (element) {
						const label = issueLabel(element);
						lines.push('  '.repeat(depth) + (parent ? localize('issueUnderParent', "{0} (under {1})", label, parent.key) : label));
						appendChildren(element, depth + 1);
					}
				}
			};
			appendChildren(null, 0);
		}
		return lines.filter(Boolean).join('\n');
	}

	private clearResults(): void {
		this.continuation = undefined;
		this.cards.clear();
		this.tree.setChildren(null, []);
	}

	private async run(operation: (token: CancellationToken) => Promise<void>, retry: PaneButton): Promise<void> {
		this.operation.clear();
		const token = cancelOnDispose(this.operation);
		try {
			await operation(token);
		} catch (error) {
			if (token.isCancellationRequested) {
				return;
			}
			if (!(error instanceof JiraError)) {
				this.present(localize('unexpectedError', "The Jira operation could not be completed."), retry);
				throw error;
			}
			if (error.code === 'configuration' || error.code === 'cloudSite' || error.code === 'authentication' || error.code === 'credentials') {
				if (error.code === 'authentication' && !this.authenticationNotified) {
					this.authenticationNotified = true;
					const handle = this.notifications.prompt(Severity.Warning, error.message, [{
						label: localize('reconnect', "Reconnect to Jira"),
						run: () => this.connect(),
					}]);
					this.authenticationNotification.value = toDisposable(() => handle.close());
				}
				if (error.code !== 'authentication') {
					this.hasCredentials.reset();
				}
				this.clearResults();
				if (error.code === 'configuration' || error.code === 'cloudSite') {
					this.present(error.message, {
						label: localize('settings', "Open Jira Settings"),
						run: () => this.preferences.openApplicationSettings({ jsonEditor: true, revealSetting: { key: 'jira.baseUrl' } }),
					});
				} else {
					this.present(error.message, this.connectButton());
				}
			} else {
				const message = error.code === 'rateLimited' && error.retryAfterSeconds !== undefined
					? localize('retryAfter', "Jira is rate limiting requests. Try again in {0} seconds.", error.retryAfterSeconds)
					: error.message;
				this.present(message, retry);
			}
		} finally {
			if (!token.isCancellationRequested) {
				this.operation.clear();
			}
		}
	}

	async refresh(): Promise<void> {
		this.needsRefresh = !this.isBodyVisible();
		if (this.needsRefresh) {
			return;
		}
		this.clearResults();
		await this.loadPage();
	}

	private loadPage(): Promise<void> {
		return this.run(async token => {
			const query = this.query;
			this.present(localize('loading', "Loading Jira issues\u2026"));
			try {
				do {
					const page = await this.jira.getIssues({ jql: query ?? defaultQuery, fields: query === undefined ? jiraHierarchyFields : jiraCardFields, continuation: this.continuation }, token);
					CancellationToken.throwIfCanceled(token);
					this.hasCredentials.set(true);
					for (const issue of page.issues) {
						this.cards.set(issue.key.toUpperCase(), { ...issue });
					}
					this.continuation = page.continuation;
				} while (query === undefined && this.continuation !== undefined);
				if (!this.cards.size && this.continuation === undefined) {
					await this.jira.validateConnection(token);
					CancellationToken.throwIfCanceled(token);
				}
				if (query === undefined) {
					const ancestors = await getJiraIssueAncestors(this.jira, Array.from(this.cards.values()), token);
					CancellationToken.throwIfCanceled(token);
					for (const issue of ancestors) {
						this.cards.set(issue.key.toUpperCase(), { ...issue, contextOnly: true });
					}
				}
			} catch (error) {
				// A response from Jira means a stored credential was used, even if the request was rejected.
				if (!token.isCancellationRequested && error instanceof JiraError && error.status !== undefined) {
					this.hasCredentials.set(true);
				}
				throw error;
			} finally {
				if (!token.isCancellationRequested) {
					this.renderIssues();
				}
			}
			this.showResults();
			await this.loadDevelopment(this.pendingDevelopment(), token);
		}, { label: localize('retry', "Retry"), run: () => this.query === undefined ? this.refresh() : this.loadPage() });
	}

	private renderIssues(): void {
		const roots = issueTree(this.cards, this.query === undefined);
		this.tree.setChildren(null, roots);
		if (roots.length && !this.tree.getFocus().length) {
			this.tree.setFocus([roots[0].element]);
		}
	}

	private pendingDevelopment(): JiraCard[] {
		return Array.from(this.cards.values()).filter(card => !card.contextOnly && !card.development);
	}

	private async loadDevelopment(cards: readonly JiraCard[], token: CancellationToken): Promise<void> {
		for (let i = 0; i < cards.length; i += maxJiraPageSize) {
			const pending = cards.slice(i, i + maxJiraPageSize);
			let statuses: ReadonlyMap<string, JiraDevelopmentStatus> | undefined;
			try {
				statuses = await this.jira.getDevelopmentStatus(pending.map(issue => issue.key), token);
			} catch (error) {
				if (!(error instanceof JiraError)) {
					throw error;
				}
			}
			CancellationToken.throwIfCanceled(token);
			for (const card of pending) {
				card.development = statuses?.get(card.key) ?? {};
				this.tree.rerender(card);
			}
		}
	}

	private showResults(): void {
		const title = this.query ?? localize('myIssues', "My active issues");
		const cards = Array.from(this.cards.values());
		const count = cards.filter(card => !card.contextOnly).length;
		let message = count || this.continuation !== undefined
			? localize('results', "{0} ({1})", title, count)
			: localize('empty', "{0}: No issues found.", title);
		if (this.query === undefined && cards.some(card => card.parentKey && !this.cards.has(card.parentKey.toUpperCase()))) {
			message = localize('unavailableParents', "{0}. Some parent issues are unavailable.", message);
		}
		this.present(message, this.continuation === undefined ? undefined : {
			label: localize('more', "Load More"), run: () => this.loadPage(),
		});
	}

	async search(): Promise<void> {
		this.queryPrompt.clear();
		const token = cancelOnDispose(this.queryPrompt);
		try {
			const query = await this.quickInput.input({
				title: localize('search', "Search Jira Issues"),
				prompt: localize('query', "Enter a JQL query, or leave it empty to see your active issues grouped by parent."),
				value: this.query,
			}, token);
			if (!token.isCancellationRequested && query !== undefined) {
				this.query = query.trim() || undefined;
				await this.refresh();
			}
		} finally {
			if (!token.isCancellationRequested) {
				this.queryPrompt.clear();
			}
		}
	}

	private openIssue(card: JiraCard): Promise<void> {
		return this.run(async token => {
			this.present(localize('loadingIssue', "Loading {0}\u2026", card.key));
			const issue = await this.jira.getIssue(card.key, token);
			CancellationToken.throwIfCanceled(token);
			const content = (development: JiraDevelopmentStatus | undefined) => [
				localize('status', "Status: {0}", issue.status?.name ?? localize('noStatus', "Not specified")),
				developmentLabel(development, true),
				localize('assignee', "Assignee: {0}", issue.assignee?.displayName ?? localize('unassigned', "Unassigned")),
				localize('project', "Project: {0}", issue.project?.name ?? localize('noProject', "Not specified")),
				'', issue.description || localize('noDescription', "No description."),
			].join('\n');
			const fields = dom.$('div', {}, content(card.development));
			const details = dom.$('div', {}, fields);
			this.present(issueTitle(issue), undefined, details);
			if (['subtask', 'task', 'bug'].includes(issueTypeKey(issue.issueType))) {
				this.renderAddToAgent(issue, details);
			}
			const section = dom.append(details, dom.$('section', {}, dom.$('h3', {}, localize('comments', "Comments"))));
			const updateDevelopment = async () => {
				if (!card.development) {
					await this.loadDevelopment([card], token);
					CancellationToken.throwIfCanceled(token);
					fields.textContent = content(card.development);
				}
			};
			await Promise.all([updateDevelopment(), this.renderComments(issue.key, section)]);
		}, { label: localize('retry', "Retry"), run: () => this.openIssue(card) });
	}

	private renderAddToAgent(issue: JiraIssue, details: HTMLElement): void {
		const container = dom.append(details, dom.$('div'));
		const button = this.detailControls.add(new Button(container, { ...defaultButtonStyles, secondary: true }));
		button.label = localize('addToAgent', "Add to Agent");
		const keys = new Set(addToAgentWhen.keys());
		this.detailControls.add(Event.runAndSubscribe(Event.filter(this.contextKeyService.onDidChangeContext, e => e.affectsSome(keys)), () => {
			const visible = this.contextKeyService.contextMatchesRules(addToAgentWhen);
			if (!visible && dom.isAncestorOfActiveElement(container)) {
				this.details.focus();
			}
			container.hidden = !visible;
		}));
		const token = cancelOnDispose(this.detailControls);
		this.detailControls.add(button.onDidClick(async () => {
			if (container.hidden) {
				return;
			}
			button.enabled = false;
			try {
				const url = issueBrowseUrl(this.configurationService, issue.key);
				const widget = await this.chatWidgets.revealChatView();
				if (token.isCancellationRequested || container.hidden) {
					return;
				}
				if (!widget) {
					throw new Error(localize('agentUnavailable', "Agent chat is unavailable."));
				}
				if (widget.input.currentModeKind !== ChatModeKind.Agent) {
					if (!widget.supportsChangingModes || !widget.viewModel || !widget.input.currentChatModesObs.get().findModeById(ChatModeKind.Agent)) {
						throw new Error(localize('agentModeUnavailable', "Agent mode is unavailable in this chat."));
					}
					await this.commands.executeCommand('workbench.action.chat.toggleAgentMode', { modeId: ChatModeKind.Agent, sessionResource: widget.viewModel.sessionResource });
				}
				if (token.isCancellationRequested || container.hidden || widget.input.currentModeKind !== ChatModeKind.Agent) {
					return;
				}
				widget.attachmentModel.addContext({
					kind: 'generic', id: `jira:${url}`, name: issue.key, icon: issueTypeIcon(issue.issueType),
					value: [issueTitle(issue), url, issue.description].filter(Boolean).join('\n\n'),
				});
				widget.focusInput();
			} catch (error) {
				this.notifications.error(localize('addToAgentFailed', "Could not add {0} to Agent. {1}", issue.key, toErrorMessage(error)));
			} finally {
				if (!token.isCancellationRequested) {
					button.enabled = true;
				}
			}
		}));
	}

	private renderComments(key: string, section: HTMLElement): Promise<void> {
		const comments = dom.append(section, dom.$('div', {}, localize('loadingComments', "Loading comments\u2026")));
		const read = this.detailControls.add(new DisposableStore());
		const refreshComments = () => {
			read.clear();
			return this.loadComments(key, comments, cancelOnDispose(read));
		};

		const composer = dom.append(section, dom.$('.jira-comment-composer'));
		const inputId = `${this.id}-comment`;
		dom.append(composer, dom.$('label', { for: inputId }, localize('addComment', "Add a comment")));
		const input = this.detailControls.add(new InputBox(composer, undefined, {
			flexibleHeight: true, flexibleMaxHeight: 160, inputBoxStyles: defaultInputBoxStyles,
		}));
		input.inputElement.id = inputId;
		const post = this.detailControls.add(new Button(composer, { ...defaultButtonStyles, disabled: true }));
		post.label = localize('postComment', "Post Comment");
		const feedback = dom.append(composer, dom.$('div', { role: 'status' }));
		const token = cancelOnDispose(this.detailControls);
		const updateButton = () => post.enabled = !input.inputElement.readOnly && !!input.value.trim();
		this.detailControls.add(input.onDidChange(updateButton));
		this.detailControls.add(post.onDidClick(async () => {
			input.inputElement.readOnly = true;
			updateButton();
			feedback.textContent = localize('postingComment', "Posting comment\u2026");
			try {
				await this.jira.addComment(key, input.value, token);
			} catch (error) {
				if (!token.isCancellationRequested) {
					feedback.textContent = localize('postCommentFailed', "Jira did not confirm the post. {0} Check the issue before trying again.", toErrorMessage(error));
				}
				return;
			} finally {
				if (!token.isCancellationRequested) {
					input.inputElement.readOnly = false;
					updateButton();
				}
			}
			if (!token.isCancellationRequested) {
				input.value = '';
				feedback.textContent = localize('commentPosted', "Comment posted.");
				await refreshComments();
			}
		}));
		return refreshComments();
	}

	private async loadComments(key: string, container: HTMLElement, token: CancellationToken): Promise<void> {
		try {
			const comments = await this.jira.getComments(key, token);
			CancellationToken.throwIfCanceled(token);
			if (!comments.length) {
				container.textContent = localize('noComments', "No comments.");
				return;
			}
			dom.clearNode(container);
			for (const comment of comments) {
				const author = comment.author ?? localize('unknownAuthor', "Unknown author");
				const byline = comment.created === undefined ? author : localize('commentByline', "{0} \u00b7 {1}", author, commentDateFormat.value.format(comment.created));
				dom.append(container, dom.$('p', {}, dom.$('strong', {}, byline), '\n', comment.body));
			}
		} catch (error) {
			if (token.isCancellationRequested) {
				return;
			}
			if (!(error instanceof JiraError)) {
				throw error;
			}
			container.textContent = localize('commentsFailed', "Could not load comments. {0}", error.message);
		}
	}

	private backToResults(): Promise<void> {
		return this.run(async token => {
			this.showResults();
			this.tree.domFocus();
			await this.loadDevelopment(this.pendingDevelopment(), token);
		}, { label: localize('retry', "Retry"), run: () => this.backToResults() });
	}

	private connectButton(): PaneButton {
		return { label: localize('connect', "Connect to Jira"), run: () => this.connect() };
	}

	private resetAuthenticationNotification(): void {
		this.authenticationNotified = false;
		this.authenticationNotification.clear();
	}

	private connect(): Promise<void> {
		return this.run(async token => {
			const site = readJiraConfiguration(this.configurationService);
			const title = localize('connectSite', "Connect to {0}", site.baseUrl);
			let cloudAccount: { email: string; scoped: boolean } | undefined;
			if (site.deployment === 'cloud') {
				const email = await this.quickInput.input({
					title, prompt: localize('email', "Enter the Atlassian account email that owns the API token."),
					validateInput: async value => isJiraAccountEmail(value.trim()) ? undefined : localize('invalidEmail', "Enter your Atlassian account email address."),
				}, token);
				if (email === undefined || token.isCancellationRequested) {
					return;
				}
				const kind = await this.quickInput.pick([
					{ label: localize('scoped', "API Token With Scopes"), scoped: true },
					{ label: localize('unscoped', "API Token Without Scopes"), scoped: false },
				], { title, placeHolder: localize('tokenKind', "Select the type of token you created in your Atlassian account.") }, token);
				if (!kind || token.isCancellationRequested) {
					return;
				}
				cloudAccount = { email: email.trim(), scoped: kind.scoped };
			}
			const accessToken = await this.quickInput.input({
				title,
				prompt: cloudAccount ? localize('apiToken', "Paste your Atlassian API token, not your password.") : localize('pat', "Enter a Jira Data Center personal access token."),
				password: true,
			}, token);
			CancellationToken.throwIfCanceled(token);
			if (accessToken !== undefined) {
				this.present(localize('connecting', "Connecting to {0}\u2026", site.baseUrl));
				await this.jira.setCredentials(site, cloudAccount ? { ...cloudAccount, apiToken: accessToken } : accessToken, token);
				CancellationToken.throwIfCanceled(token);
				this.resetAuthenticationNotification();
				this.hasCredentials.set(true);
				await this.refresh();
			}
		}, this.connectButton());
	}

	disconnect(): Promise<void> {
		this.queryPrompt.clear();
		return this.run(async token => {
			const site = readJiraConfiguration(this.configurationService);
			this.clearResults();
			this.hasCredentials.reset();
			this.present(localize('disconnecting', "Disconnecting from {0}\u2026", site.baseUrl));
			await this.jira.clearCredentials(site);
			CancellationToken.throwIfCanceled(token);
			this.resetAuthenticationNotification();
			this.query = undefined;
			this.present(localize('disconnected', "Disconnected from {0}.", site.baseUrl), this.connectButton());
		}, { label: localize('retry', "Retry"), run: () => this.disconnect() });
	}
}
