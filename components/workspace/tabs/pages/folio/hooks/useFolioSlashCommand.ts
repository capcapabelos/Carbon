import { useState, useRef, useCallback } from 'react';
import { exec } from './useFolioFormat';

export function useFolioSlashCommand({
  insertBlock,
  savedSelRange,
}: {
  insertBlock: (blockId: string) => void;
  savedSelRange: React.MutableRefObject<Range | null>;
}) {
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [slashMenuPos, setSlashMenuPos] = useState<{x:number;y:number}>({x:0,y:0});
  const [slashQuery, setSlashQuery] = useState('');
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
  
  const slashAnchorNode = useRef<Node | null>(null);
  const slashStartOffset = useRef<number>(0);

  const slashInsert = useCallback((blockId: string) => {
    const node = slashAnchorNode.current;
    if (node && node.textContent) {
      const sel = window.getSelection();
      const text = node.textContent;
      const endOffset = sel?.focusNode === node ? sel.focusOffset : text.length;
      node.textContent = text.substring(0, slashStartOffset.current) + text.substring(endOffset);
      if (sel) {
        const range = document.createRange();
        const newOffset = Math.min(slashStartOffset.current, node.textContent.length);
        range.setStart(node, newOffset);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        savedSelRange.current = range.cloneRange();
      }
    }
    setSlashMenuOpen(false);
    setSlashQuery('');
    slashAnchorNode.current = null;
    insertBlock(blockId);
  }, [insertBlock, savedSelRange]);

  const handleSlashSelect = useCallback((id: string) => {
    if (['paragraph','h1','h2','h3'].includes(id)) {
      const nd = slashAnchorNode.current;
      if (nd && nd.textContent) {
        const s2 = window.getSelection();
        const t2 = nd.textContent;
        const e2 = s2?.focusNode === nd ? s2.focusOffset : t2.length;
        nd.textContent = t2.substring(0, slashStartOffset.current) + t2.substring(e2);
      }
      setSlashMenuOpen(false); 
      setSlashQuery('');
      if (id !== 'paragraph') {
        const tag = id === 'h1' ? 'H1' : id === 'h2' ? 'H2' : 'H3';
        exec('formatBlock', tag);
      }
    } else {
      slashInsert(id);
    }
  }, [slashInsert]);

  return {
    slashMenuOpen,
    setSlashMenuOpen,
    slashMenuPos,
    setSlashMenuPos,
    slashQuery,
    setSlashQuery,
    slashSelectedIdx,
    setSlashSelectedIdx,
    slashAnchorNode,
    slashStartOffset,
    slashInsert,
    handleSlashSelect
  };
}
