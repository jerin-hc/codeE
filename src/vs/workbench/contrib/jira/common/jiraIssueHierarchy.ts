/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { IJiraService, JiraError } from '../../../../platform/jira/common/jira.js';
import { maxJiraPageSize } from '../../../../platform/jira/common/jiraConfiguration.js';
import { isJiraIssueKey, JiraIssue, JiraSearchResult } from '../../../../platform/jira/common/jiraModels.js';

export const jiraCardFields = ['summary', 'status', 'created', 'issueType'] as const;
export const jiraHierarchyFields = [...jiraCardFields, 'parentKey'] as const;

/** Follow only parent links, once per key, without applying the assigned-issue query to ancestors. */
export async function getJiraIssueAncestors(jira: IJiraService, assigned: readonly JiraIssue[], token: CancellationToken): Promise<JiraIssue[]> {
	const known = new Set(assigned.map(issue => issue.key.toUpperCase()));
	const ancestors: JiraIssue[] = [];
	let level = assigned;
	while (level.length) {
		const keys: string[] = [];
		for (const issue of level) {
			const key = issue.parentKey?.toUpperCase();
			if (key && !known.has(key)) {
				if (!isJiraIssueKey(key)) {
					throw new JiraError('invalidResponse');
				}
				known.add(key);
				keys.push(key);
			}
		}
		const next: JiraIssue[] = [];
		for (let i = 0; i < keys.length; i += maxJiraPageSize) {
			const batch = new Set(keys.slice(i, i + maxJiraPageSize));
			const jql = `key in (${[...batch].join(',')})`;
			const maxResults = batch.size;
			let continuation: string | undefined;
			do {
				CancellationToken.throwIfCanceled(token);
				let page: JiraSearchResult;
				try {
					page = await jira.getIssues({ jql, fields: jiraHierarchyFields, maxResults, continuation }, token);
				} catch (error) {
					if (error instanceof JiraError && (error.code === 'permission' || error.code === 'notFound')) {
						break;
					}
					throw error;
				}
				CancellationToken.throwIfCanceled(token);
				for (const issue of page.issues) {
					if (batch.delete(issue.key.toUpperCase())) {
						next.push(issue);
					}
				}
				continuation = page.continuation;
			} while (continuation !== undefined);
		}
		ancestors.push(...next);
		level = next;
	}
	return ancestors;
}
