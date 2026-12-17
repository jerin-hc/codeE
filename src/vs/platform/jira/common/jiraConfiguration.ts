/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../../nls.js';
import { IConfigurationService } from '../../configuration/common/configuration.js';
import { ConfigurationScope, IConfigurationNode } from '../../configuration/common/configurationRegistry.js';
import { JiraError } from './jira.js';
import { JiraSite } from './jiraModels.js';

export interface JiraConfiguration extends JiraSite {
	readonly requestTimeoutMs: number;
	readonly pageSize: number;
	readonly developmentFields?: Readonly<Record<string, { readonly branchCreated?: number; readonly prMerged?: number }>>;
}

export const maxJiraPageSize = 100;
const maxTimeoutMs = 120_000;

export const jiraConfigurationNode: IConfigurationNode = {
	id: 'jira',
	title: localize('jira.configuration.title', "Jira"),
	scope: ConfigurationScope.APPLICATION,
	properties: {
		'jira.baseUrl': {
			type: 'string', default: '', disallowConfigurationDefault: true,
			description: localize('jira.baseUrl', "HTTPS URL of the Jira site, including its context path if applicable. Do not include credentials."),
		},
		'jira.deployment': {
			type: 'string', enum: ['cloud', 'dataCenter'], default: 'cloud', disallowConfigurationDefault: true,
			description: localize('jira.deployment', "Selects the API and authentication method for this Jira site."),
		},
		'jira.requestTimeoutMs': {
			type: 'integer', minimum: 1, maximum: maxTimeoutMs, default: 30_000,
			description: localize('jira.requestTimeoutMs', "Maximum time in milliseconds for a Jira HTTP request, including reading its response."),
		},
		'jira.pageSize': {
			type: 'integer', minimum: 1, maximum: maxJiraPageSize, default: 50,
			description: localize('jira.pageSize', "Default number of issues requested per Jira search page."),
		},
		'jira.developmentFields': {
			type: 'object', default: {}, disallowConfigurationDefault: true,
			description: localize('jira.developmentFields', "Numeric Jira custom field IDs by site URL. Each field must contain 1 for confirmed activity, 0 for confirmed absence, or be empty if unknown."),
			additionalProperties: {
				type: 'object', additionalProperties: false,
				properties: {
					branchCreated: { type: 'integer', minimum: 1, description: localize('jira.branchCreatedField', "Field recording whether a linked branch was created.") },
					prMerged: { type: 'integer', minimum: 1, description: localize('jira.prMergedField', "Field recording whether a linked pull request was merged.") },
				},
			},
		},
	},
};

export function normalizeJiraSite(site: JiraSite): JiraSite {
	const url = URL.parse(site.baseUrl);
	if ((site.deployment !== 'cloud' && site.deployment !== 'dataCenter') || !url || !/^https:\/\//i.test(site.baseUrl) || url.username || url.password || /[?#\\\s]/.test(site.baseUrl)) {
		throw new JiraError('configuration');
	}
	return { deployment: site.deployment, baseUrl: url.href.replace(/\/+$/, '') };
}

export function readJiraConfiguration(configurationService: IConfigurationService): JiraConfiguration {
	const configuration = configurationService.getValue<JiraConfiguration>('jira');
	const { pageSize, requestTimeoutMs } = configuration;
	if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > maxJiraPageSize || !Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1 || requestTimeoutMs > maxTimeoutMs) {
		throw new JiraError('configuration');
	}
	return { ...normalizeJiraSite(configuration), pageSize, requestTimeoutMs, developmentFields: configuration.developmentFields };
}
