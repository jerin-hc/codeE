/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../base/common/cancellation.js';
import { IChannel, IServerChannel } from '../../../base/parts/ipc/common/ipc.js';
import { JiraError } from './jira.js';
import { IJiraCloudRequestService, JiraCloudRequestService, JiraRequest } from './jiraRequest.js';

export const jiraCloudChannel = 'jiraCloudRequest';

type Reply = { ok: true; value: unknown } | { ok: false; code: JiraError['code']; status?: number; retryAfterSeconds?: number };

export class JiraCloudRequestChannel implements IServerChannel {
	private readonly transport = new JiraCloudRequestService();

	listen(): never { throw new Error('Jira Cloud requests do not expose events'); }

	async call<T>(_context: string, command: string, options: JiraRequest, token = CancellationToken.None): Promise<T> {
		if (command !== 'request') {
			throw new Error('Unsupported Jira Cloud request');
		}
		let reply: Reply;
		try {
			reply = { ok: true, value: await this.transport.request(options, token) };
		} catch (error) {
			if (!(error instanceof JiraError)) {
				throw error;
			}
			reply = { ok: false, code: error.code, status: error.status, retryAfterSeconds: error.retryAfterSeconds };
		}
		return reply as T;
	}
}

export class JiraCloudRequestChannelClient implements IJiraCloudRequestService {
	declare readonly _serviceBrand: undefined;
	constructor(private readonly channel: IChannel) { }

	async request(options: JiraRequest, token: CancellationToken): Promise<unknown> {
		const reply = await this.channel.call<Reply>('request', options, token);
		if (!reply.ok) {
			throw new JiraError(reply.code, reply.status, reply.retryAfterSeconds);
		}
		return reply.value;
	}
}
