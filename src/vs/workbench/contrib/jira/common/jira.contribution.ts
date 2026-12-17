/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Extensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { IJiraService } from '../../../../platform/jira/common/jira.js';
import { jiraConfigurationNode } from '../../../../platform/jira/common/jiraConfiguration.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { JiraService } from './jiraService.js';

Registry.as<IConfigurationRegistry>(Extensions.Configuration).registerConfiguration(jiraConfigurationNode);
registerSingleton(IJiraService, JiraService, InstantiationType.Delayed);
