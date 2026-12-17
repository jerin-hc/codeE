/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../base/browser/dom.js';
import { Button } from '../../../../base/browser/ui/button/button.js';
import { IconLabel } from '../../../../base/browser/ui/iconLabel/iconLabel.js';
import { IListRenderer } from '../../../../base/browser/ui/list/list.js';
import { CancellationToken, cancelOnDispose } from '../../../../base/common/cancellation.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { safeIntl } from '../../../../base/common/date.js';
import { Event } from '../../../../base/common/event.js';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { regionalLocale } from '../../../../base/common/platform.js';
import { localize } from '../../../../nls.js';
import { CONTEXT_ACCESSIBILITY_MODE_ENABLED } from '../../../../platform/accessibility/common/accessibility.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ContextKeyExpr, IContextKeyService, RawContextKey } from '../../../../platform/contextkey/common/contextkey.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IJiraService, JiraError } from '../../../../platform/jira/common/jira.js';
import { maxJiraPageSize, readJiraConfiguration } from '../../../../platform/jira/common/jiraConfiguration.js';
import { isJiraAccountEmail, JiraDevelopmentStatus, JiraIssue } from '../../../../platform/jira/common/jiraModels.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { WorkbenchList } from '../../../../platform/list/browser/listService.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { defaultButtonStyles } from '../../../../platform/theme/browser/defaultStyles.js';
import { asCssVariable, contrastBorder, registerColor } from '../../../../platform/theme/common/colorRegistry.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { IViewPaneOptions, ViewPane } from '../../../browser/parts/views/viewPane.js';
import { IViewDescriptorService } from '../../../common/views.js';
import { IPreferencesService } from '../../../services/preferences/common/preferences.js';
import { AccessibilityVerbositySettingId } from '../../accessibility/browser/accessibilityConfiguration.js';
import './media/jiraViewPane.css';

const defaultQuery = 'assignee = currentUser() AND statusCategory != Done ORDER BY created DESC, key ASC';
const createdDateFormat = safeIntl.DateTimeFormat(regionalLocale, { dateStyle: 'medium' });
export const jiraHasCredentials = new RawContextKey<boolean>('jiraHasCredentials', false);

function cardBorder(id: string, neon: string, description: string): string {
	return asCssVariable(registerColor(id, { dark: neon, light: neon, hcDark: contrastBorder, hcLight: contrastBorder }, description));
}

const otherBorder = cardBorder('jira.issueBorder', '#FF10F0', localize('issueBorder', "Card border for Jira issues without a workflow-specific color."));
const workflowStatuses = new Map([
	['todo', cardBorder('jira.toDoBorder', '#1F51FF', localize('toDoBorder', "Card border for To Do Jira issues."))],
	['inprogress', cardBorder('jira.inProgressBorder', '#00FFFF', localize('inProgressBorder', "Card border for In Progress Jira issues."))],
	['paused', cardBorder('jira.pausedBorder', '#FF5F1F', localize('pausedBorder', "Card border for Paused Jira issues."))],
	['inreview', cardBorder('jira.inReviewBorder', '#BC13FE', localize('inReviewBorder', "Card border for In Review Jira issues."))],
]);

const issueTypeIcons = new Map([
	['task', Codicon.tasklist],
	['subtask', Codicon.typeHierarchySub],
	['story', Codicon.bookmark],
	['bug', Codicon.bug],
	['epic', Codicon.zap],
]);

function jiraNameKey(name: string | undefined): string {
	return name?.toLowerCase().replace(/[\s-]/g, '') ?? '';
}

function issueTitle(issue: JiraIssue): string {
	return issue.summary ? localize('issueTitle', "{0}: {1}", issue.key, issue.summary) : issue.key;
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
	readonly development?: JiraDevelopmentStatus;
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

function issueLabel(issue: JiraCard): string {
	const title = issue.issueType?.name ? localize('issueTitleWithType', "{0}, {1}", issueTitle(issue), issue.issueType.name) : issueTitle(issue);
	const metadata = issueMetadata(issue);
	return metadata
		? localize('issueLabelWithMetadata', "{0}, {1}, {2}", title, metadata, developmentLabel(issue.development))
		: localize('issueLabel', "{0}, {1}", title, developmentLabel(issue.development));
}

const issueRenderer: IListRenderer<JiraCard, IconLabel> = {
	templateId: 'jiraIssue',
	renderTemplate: container => new IconLabel(container),
	renderElement: (issue, _index, label) => {
		const iconPath = issue.issueType?.subtask ? Codicon.typeHierarchySub : issueTypeIcons.get(jiraNameKey(issue.issueType?.name)) ?? Codicon.issues;
		label.setLabel(issueTitle(issue), developmentLabel(issue.development), { suffix: issueMetadata(issue), title: issueLabel(issue), extraClasses: ['jira-issue-card'], iconPath });
		label.element.style.setProperty('--jira-card-border', workflowStatuses.get(jiraNameKey(issue.status?.name)) ?? otherBorder);
	},
	disposeTemplate: label => label.dispose(),
};

interface PaneButton {
	label: string;
	run(): void;
}

export class JiraViewPane extends ViewPane {
	private readonly operation = this._register(new DisposableStore());
	private readonly queryPrompt = this._register(new DisposableStore());
	private readonly hasCredentials = jiraHasCredentials.bindTo(this.scopedContextKeyService);
	private query: string | undefined;
	private continuation: string | undefined;
	private needsRefresh = true;
	private root!: HTMLElement;
	private message!: HTMLElement;
	private details!: HTMLElement;
	private listContainer!: HTMLElement;
	private list!: WorkbenchList<JiraCard>;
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
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
	}

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);
		this.root = dom.append(container, dom.$('.jira-pane'));
		this.message = dom.append(this.root, dom.$('.jira-message', { role: 'status', tabindex: -1 }));
		this.listContainer = dom.append(this.root, dom.$('.jira-list'));
		this.list = this._register(this.instantiationService.createInstance(WorkbenchList<JiraCard>, 'JiraIssues', this.listContainer,
			{ getHeight: () => 82, getTemplateId: () => issueRenderer.templateId }, [issueRenderer], {
				multipleSelectionSupport: false,
				identityProvider: { getId: issue => issue.id },
				accessibilityProvider: { getWidgetAriaLabel: () => localize('issues', "Jira issues"), getAriaLabel: issueLabel },
				keyboardNavigationLabelProvider: { getKeyboardNavigationLabel: issueTitle },
				overrideStyles: this.getLocationBasedColors().listOverrideStyles,
			}));
		this._register(this.list.onDidOpen(({ element }) => {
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
		if (!this.list) {
			super.focus();
		} else if (!this.details.hidden) {
			this.details.focus();
		} else if (!this.listContainer.hidden) {
			this.list.domFocus();
		} else if (this.buttonAction) {
			this.button.focus();
		} else {
			this.message.focus();
		}
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
		this.list?.layout(this.listContainer.clientHeight, width);
	}

	private present(message: string, action?: PaneButton, details?: string): void {
		const hadFocus = dom.isAncestorOfActiveElement(this.root);
		const focusLeavingList = dom.isAncestorOfActiveElement(this.listContainer) && (!this.list.length || details !== undefined);
		const focusLeavingDetails = dom.isActiveElement(this.details) && details === undefined;
		const focusLeavingButton = dom.isAncestorOfActiveElement(this.buttonContainer) && !action;
		this.message.textContent = message;
		this.details.textContent = details ?? '';
		this.details.hidden = details === undefined;
		this.listContainer.hidden = !this.list.length || details !== undefined;
		this.buttonAction = action;
		this.buttonContainer.hidden = !action;
		if (action) {
			this.button.label = action.label;
		}
		if (!this.listContainer.hidden) {
			this.list.layout(this.listContainer.clientHeight, this.listContainer.clientWidth);
		}
		if (hadFocus && (focusLeavingList || focusLeavingDetails || focusLeavingButton || dom.isActiveElement(this.message))) {
			this.focus();
		}
	}

	getAccessibleContent(): string {
		return [
			this.message.textContent,
			this.details.hidden ? undefined : this.details.textContent,
			...(!this.listContainer.hidden ? Array.from({ length: this.list.length }, (_, i) => issueLabel(this.list.element(i))) : []),
		].filter(Boolean).join('\n');
	}

	private clearResults(): void {
		this.continuation = undefined;
		this.list.splice(0, this.list.length);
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
			do {
				this.present(localize('loading', "Loading Jira issues\u2026"));
				const page = await this.jira.getIssues({ jql: query ?? defaultQuery, fields: ['summary', 'status', 'created', 'issueType'], continuation: this.continuation }, token).catch(error => {
					// A response from Jira means a stored credential was used, even if the request was rejected.
					if (!token.isCancellationRequested && error instanceof JiraError && error.status !== undefined) {
						this.hasCredentials.set(true);
					}
					throw error;
				});
				CancellationToken.throwIfCanceled(token);
				this.hasCredentials.set(true);
				const issues = query === undefined ? page.issues.filter(issue => workflowStatuses.has(jiraNameKey(issue.status?.name))) : page.issues;
				this.list.splice(this.list.length, 0, issues);
				if (this.list.length && !this.list.getFocus().length) {
					this.list.setFocus([0]);
				}
				this.continuation = page.continuation;
			} while (query === undefined && this.continuation !== undefined && this.isBodyVisible());
			this.showResults();
			await this.loadDevelopment(0, this.list.length, token);
		}, { label: localize('retry', "Retry"), run: () => this.loadPage() });
	}

	private async loadDevelopment(start: number, end: number, token: CancellationToken): Promise<void> {
		for (let i = start; i < end; i += maxJiraPageSize) {
			const cards = Array.from({ length: Math.min(maxJiraPageSize, end - i) }, (_, offset) => this.list.element(i + offset));
			const pending = cards.filter(card => !card.development);
			if (!pending.length) {
				continue;
			}
			let statuses: ReadonlyMap<string, JiraDevelopmentStatus> | undefined;
			try {
				statuses = await this.jira.getDevelopmentStatus(pending.map(issue => issue.key), token);
			} catch (error) {
				if (!(error instanceof JiraError)) {
					throw error;
				}
			}
			CancellationToken.throwIfCanceled(token);
			this.list.splice(i, cards.length, cards.map(card => card.development ? card : { ...card, development: statuses?.get(card.key) ?? {} }));
		}
	}

	private showResults(): void {
		const title = this.query ?? localize('myIssues', "My active issues");
		const message = this.list.length || this.continuation !== undefined
			? localize('results', "{0} ({1})", title, this.list.length)
			: localize('empty', "{0}: No issues found.", title);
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
				prompt: localize('query', "Enter a JQL query, or leave it empty to see your active issues, newest created first."),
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
			this.present(issueTitle(issue), { label: localize('back', "Back to Results"), run: () => this.backToResults() }, content(card.development));
			if (!card.development) {
				const index = this.list.indexOf(card);
				await this.loadDevelopment(index, index + 1, token);
				CancellationToken.throwIfCanceled(token);
				this.details.textContent = content(this.list.element(index).development);
			}
		}, { label: localize('retry', "Retry"), run: () => this.openIssue(card) });
	}

	private backToResults(): Promise<void> {
		return this.run(async token => {
			this.showResults();
			this.list.domFocus();
			await this.loadDevelopment(0, this.list.length, token);
		}, { label: localize('retry', "Retry"), run: () => this.backToResults() });
	}

	private connectButton(): PaneButton {
		return { label: localize('connect', "Connect to Jira"), run: () => this.connect() };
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
			this.query = undefined;
			this.present(localize('disconnected', "Disconnected from {0}.", site.baseUrl), this.connectButton());
		}, { label: localize('retry', "Retry"), run: () => this.disconnect() });
	}
}
