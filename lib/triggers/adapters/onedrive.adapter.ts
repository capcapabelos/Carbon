// lib/triggers/adapters/onedrive.adapter.ts
import type { TriggerAdapter } from '../types';

export const onedriveTriggerAdapter: TriggerAdapter = {
  name: 'OneDrive',
  mode: 'polling',
  serviceType: 'onedrive',
  pollingInterval: 180_000, // 3 minutes

  async poll({ credentials, nodeParams, lastPollState }) {
    const token = credentials.accessToken || '';
    if (!token) return { items: [], pollState: lastPollState };

    // Use delta query: if we have a previous deltaLink, resume from there;
    // otherwise start an initial sync from the root.
    const url = lastPollState?.deltaLink
      ? lastPollState.deltaLink
      : 'https://graph.microsoft.com/v1.0/me/drive/root/delta';

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) {
      return { items: [], pollState: lastPollState };
    }

    const data = await res.json();
    const changedFiles: any[] = data.value || [];

    // Follow @odata.nextLink pages until we get the @odata.deltaLink
    let nextLink: string | undefined = data['@odata.nextLink'];
    let deltaLink: string | undefined = data['@odata.deltaLink'];

    while (nextLink && !deltaLink) {
      const pageRes = await fetch(nextLink, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!pageRes.ok) break;

      const pageData = await pageRes.json();
      changedFiles.push(...(pageData.value || []));
      nextLink = pageData['@odata.nextLink'];
      deltaLink = pageData['@odata.deltaLink'];
    }

    // On the very first sync we don't emit items (just capture the baseline).
    const isInitialSync = !lastPollState?.deltaLink;
    const items = isInitialSync ? [] : changedFiles;

    return {
      items,
      pollState: {
        deltaLink: deltaLink || lastPollState?.deltaLink,
        lastPollTime: Date.now(),
      },
    };
  },
};
