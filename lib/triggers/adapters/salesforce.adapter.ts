// lib/triggers/adapters/salesforce.adapter.ts
import type { TriggerAdapter } from '../types';

export const salesforceTriggerAdapter: TriggerAdapter = {
  name: 'Salesforce',
  mode: 'polling',
  serviceType: 'salesforce',
  pollingInterval: 180_000, // 3 minutes

  async poll({ credentials, nodeParams, lastPollState }) {
    const token = credentials.accessToken || '';
    const instanceUrl = credentials.instanceUrl || '';
    if (!token || !instanceUrl) return { items: [], pollState: lastPollState };

    const sobject = nodeParams.sobject || nodeParams.resource || 'Lead';
    const lastTime = lastPollState?.lastModifiedDate || new Date(Date.now() - 300_000).toISOString();

    const query = encodeURIComponent(
      `SELECT Id, Name, CreatedDate, LastModifiedDate FROM ${sobject} WHERE LastModifiedDate > ${lastTime} ORDER BY LastModifiedDate DESC LIMIT ${nodeParams.maxResults || 20}`
    );

    const res = await fetch(`${instanceUrl}/services/data/v59.0/query/?q=${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) return { items: [], pollState: lastPollState };

    const data = await res.json();
    const records = data.records || [];

    return {
      items: records,
      pollState: { lastModifiedDate: new Date().toISOString() },
    };
  },
};
