import { useState, useEffect } from 'react';

export function useFolioBacklinks(docId: string | undefined, activeSidebar: string | null) {
  const [inboundLinks, setInboundLinks] = useState<any[]>([]);
  const [outboundLinks, setOutboundLinks] = useState<any[]>([]);
  const [isFetchingLinks, setIsFetchingLinks] = useState(false);

  useEffect(() => {
    if (activeSidebar !== 'links' || !docId) return;
    let isMounted = true;
    setIsFetchingLinks(true);

    Promise.all([
      fetch(`/api/pages/backlinks?resourceId=${docId}&resourceType=page`).then(r => r.json()),
      fetch(`/api/pages/backlinks?pageId=${docId}`).then(r => r.json())
    ]).then(([inboundData, outboundData]) => {
      if (!isMounted) return;
      if (inboundData.backlinks) setInboundLinks(inboundData.backlinks);
      if (outboundData.references) setOutboundLinks(outboundData.references);
    }).catch(err => console.error('Error fetching backlinks:', err))
      .finally(() => { if (isMounted) setIsFetchingLinks(false); });

    return () => { isMounted = false; };
  }, [activeSidebar, docId]);

  return {
    inboundLinks,
    outboundLinks,
    isFetchingLinks
  };
}
