/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { CancellationToken, CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { isCancellationError } from '../../../../../base/common/errors.js';
import { MarkdownString } from '../../../../../base/common/htmlContent.js';
import { upcastPartial } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { IJiraService } from '../../../../../platform/jira/common/jira.js';
import { Progress } from '../../../../../platform/progress/common/progress.js';
import { JiraAddCommentTool } from '../../common/jiraAddCommentTool.js';

suite('JiraAddCommentTool', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();
	const site = { deployment: 'cloud', baseUrl: 'https://example.atlassian.net', pageSize: 50, requestTimeoutMs: 1000 };

	function setupTool(addComment: IJiraService['addComment'] = () => assert.fail('Unexpected Jira write')) {
		const configuration = new TestConfigurationService({ jira: site });
		const tool = new JiraAddCommentTool(upcastPartial<IJiraService>({ addComment }), configuration);
		const prepare = (parameters: object) => tool.prepareToolInvocation({ parameters, toolCallId: 'call', chatSessionResource: undefined });
		const invoke = (parameters: Record<string, unknown>, token = CancellationToken.None) => tool.invoke({
			callId: 'call', toolId: JiraAddCommentTool.definition.id, parameters, context: undefined,
		}, async () => 0, Progress.None, token);
		return { prepare, invoke, configuration };
	}

	test('previews the destination and literal text, then posts once and returns only the ID', async () => {
		const calls: Parameters<IJiraService['addComment']>[] = [];
		const { prepare, invoke } = setupTool(async (...args) => { calls.push(args); return '20001'; });
		const token = store.add(new CancellationTokenSource()).token;
		const comment = ' Ready for review.\n```\n[link](command:example) ';
		const parameters = { issueIdOrKey: '10042', comment };
		const { confirmationMessages } = await prepare(parameters);
		assert.deepStrictEqual({ preview: confirmationMessages, calls }, {
			preview: {
				title: 'Post this comment to 10042 on https://example.atlassian.net?',
				message: new MarkdownString().appendCodeblock('text', comment),
				allowAutoConfirm: false,
			},
			calls: [],
		});
		const result = await invoke(parameters, token);
		assert.deepStrictEqual({ calls, result }, { calls: [['10042', comment, token]], result: { content: [{ kind: 'text', value: '20001' }] } });
	});

	test('rejects invalid input before requesting confirmation', async () => {
		const { prepare } = setupTool();
		await assert.rejects(prepare({ issueIdOrKey: '../comment', comment: 'hello' }), { code: 'invalidIssueIdOrKey' });
		await assert.rejects(prepare({ issueIdOrKey: 'DEMO-123', comment: ' \n' }), { code: 'invalidComment' });
	});

	test('does not post to a different site after confirmation', async () => {
		const { prepare, invoke, configuration } = setupTool();
		const parameters = { issueIdOrKey: 'DEMO-123', comment: 'Ready for review.' };
		await prepare(parameters);
		await configuration.setUserConfiguration('jira', { ...site, baseUrl: 'https://other.atlassian.net' });
		await assert.rejects(invoke(parameters), /destination could not be verified/);
	});

	test('cancellation before dispatch does not write to Jira', async () => {
		const { prepare, invoke } = setupTool();
		const parameters = { issueIdOrKey: 'DEMO-123', comment: 'Ready for review.' };
		await prepare(parameters);
		await assert.rejects(invoke(parameters, CancellationToken.Cancelled), isCancellationError);
	});
});
