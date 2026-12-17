/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { MarkdownString } from '../../../../base/common/htmlContent.js';
import { localize } from '../../../../nls.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { IJiraService, JiraError } from '../../../../platform/jira/common/jira.js';
import { readJiraConfiguration } from '../../../../platform/jira/common/jiraConfiguration.js';
import { isJiraIssueIdOrKey, JiraSite } from '../../../../platform/jira/common/jiraModels.js';
import { ChatContextKeys } from '../../chat/common/actions/chatContextKeys.js';
import { createToolSimpleTextResult } from '../../chat/common/tools/builtinTools/toolHelpers.js';
import { CountTokensCallback, IPreparedToolInvocation, IToolData, IToolImpl, IToolInvocation, IToolInvocationPreparationContext, IToolResult, ToolDataSource, ToolProgress } from '../../chat/common/tools/languageModelToolsService.js';

export class JiraAddCommentTool implements IToolImpl {
	static readonly definition: IToolData = {
		id: 'vscode_jiraAddComment',
		toolReferenceName: 'jiraAddComment',
		displayName: localize('jira.addComment.displayName', "Add Jira Comment"),
		userDescription: localize('jira.addComment.description', "Post a comment to an issue on your configured Jira site."),
		modelDescription: 'Post a plain-text comment to an existing Jira issue when the user asks to publish it, not to draft or review it. This creates a persistent comment as the connected Jira account and returns the comment ID. If the outcome is uncertain, check the issue before retrying to avoid duplicate comments.',
		icon: Codicon.comment,
		source: ToolDataSource.Internal,
		when: ContextKeyExpr.and(ChatContextKeys.enabled, ContextKeyExpr.has('config.jira.baseUrl')),
		canBeReferencedInPrompt: true,
		canRequestPreApproval: true,
		inputSchema: {
			type: 'object',
			properties: {
				issueIdOrKey: { type: 'string', description: 'Jira issue key (e.g. DEMO-123) or numeric issue ID as a string.' },
				comment: { type: 'string', description: 'The exact plain-text comment to publish, including any line breaks.' },
			},
			required: ['issueIdOrKey', 'comment'],
			additionalProperties: false,
		},
	};

	// Bind the write to the site and text shown during preparation, even if settings change while awaiting approval.
	private readonly prepared = new WeakMap<object, { callId: string; site: JiraSite; issueIdOrKey: string; comment: string }>();

	constructor(
		@IJiraService private readonly jira: IJiraService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
	) { }

	async prepareToolInvocation(context: IToolInvocationPreparationContext): Promise<IPreparedToolInvocation> {
		const { issueIdOrKey, comment } = context.parameters ?? {};
		if (typeof issueIdOrKey !== 'string' || !isJiraIssueIdOrKey(issueIdOrKey)) {
			throw new JiraError('invalidIssueIdOrKey');
		}
		if (typeof comment !== 'string' || !comment.trim()) {
			throw new JiraError('invalidComment');
		}
		const site = readJiraConfiguration(this.configurationService);
		this.prepared.set(context.parameters, { callId: context.toolCallId, site, issueIdOrKey, comment });
		return {
			invocationMessage: localize('jira.addComment.posting', "Posting a comment to {0}", issueIdOrKey),
			confirmationMessages: {
				title: localize('jira.addComment.confirm', "Post this comment to {0} on {1}?", issueIdOrKey, site.baseUrl),
				message: new MarkdownString().appendCodeblock('text', comment),
				allowAutoConfirm: false,
			},
		};
	}

	async invoke(invocation: IToolInvocation, _countTokens: CountTokensCallback, _progress: ToolProgress, token: CancellationToken): Promise<IToolResult> {
		CancellationToken.throwIfCanceled(token);
		const prepared = this.prepared.get(invocation.parameters);
		this.prepared.delete(invocation.parameters);
		const site = readJiraConfiguration(this.configurationService);
		if (!prepared || prepared.callId !== invocation.callId || site.baseUrl !== prepared.site.baseUrl || site.deployment !== prepared.site.deployment) {
			throw new Error(localize('jira.addComment.reviewAgain', "The Jira comment or its destination could not be verified. Review the comment again before posting."));
		}
		const commentId = await this.jira.addComment(prepared.issueIdOrKey, prepared.comment, token);
		return createToolSimpleTextResult(commentId);
	}
}
