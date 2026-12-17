/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { Extensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IJiraService } from '../../../../platform/jira/common/jira.js';
import { jiraConfigurationNode } from '../../../../platform/jira/common/jiraConfiguration.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { ILanguageModelToolsService, ToolDataSource } from '../../chat/common/tools/languageModelToolsService.js';
import { JiraAddCommentTool } from './jiraAddCommentTool.js';
import { JiraService } from './jiraService.js';

Registry.as<IConfigurationRegistry>(Extensions.Configuration).registerConfiguration(jiraConfigurationNode);
registerSingleton(IJiraService, JiraService, InstantiationType.Delayed);

class JiraChatToolsContribution extends Disposable implements IWorkbenchContribution {
	static readonly ID = 'workbench.contrib.jira.chatTools';

	constructor(
		@ILanguageModelToolsService toolsService: ILanguageModelToolsService,
		@IInstantiationService instantiationService: IInstantiationService,
	) {
		super();
		this._register(toolsService.registerTool(JiraAddCommentTool.definition, instantiationService.createInstance(JiraAddCommentTool)));
		const toolSet = this._register(toolsService.createToolSet(ToolDataSource.Internal, 'vscode-jira', 'jira', {
			icon: Codicon.issues,
			description: localize('jira.toolSet', "Jira"),
		}));
		this._register(toolSet.addTool(JiraAddCommentTool.definition));
	}
}

registerWorkbenchContribution2(JiraChatToolsContribution.ID, JiraChatToolsContribution, WorkbenchPhase.AfterRestored);
